(function attachLyricsJobManager(root) {
  const defaultLyricsCore =
    (root && root.lyricsCore) ||
    (typeof require === "function" ? require("../../shared/lyrics-core") : null);

  const STAGE_LABELS = Object.freeze({
    loading_model: "모델 불러오는 중…",
    converting: "오디오 변환 중…",
    isolating_vocals: "보컬 분리 중…",
    transcribing: "AI 전사 중…",
    aligning: "가사 싱크 맞추는 중…",
    gemini_uploading: "클라우드 AI에 음원 업로드 중…",
    gemini_transcribing: "클라우드 AI 전사 중…",
    align_scraping: "공식 가사 검색 중…",
    align_gemini: "AI 가사 보정 중…",
    align_gemini_fallback: "AI 서버 혼잡 · 예비 모델로 보정 재시도 중…",
    saving: "저장 중…",
    cancelled: "취소됨",
  });

  const ALIGN_FALLBACK_MESSAGES = Object.freeze({
    scrape_timeout: "AI 가사 보정 실패 (공식 가사 검색 시간 초과) · 'AI 가사 보정'으로 다시 시도할 수 있습니다",
    scrape_not_found: "AI 가사 보정 실패 (일치하는 공식 가사 미발견) · 'AI 가사 보정'으로 다시 시도할 수 있습니다",
    empty_official_lyrics: "AI 가사 보정 실패 (일치하는 공식 가사 미발견) · 'AI 가사 보정'으로 다시 시도할 수 있습니다",
    gemini_timeout: "AI 가사 보정 실패 (AI 응답 시간 초과) · 'AI 가사 보정'으로 다시 시도할 수 있습니다",
    gemini_overloaded: "AI 가사 보정 실패 (서버 혼잡 · 503) · 잠시 후 'AI 가사 보정'으로 다시 시도하세요",
    gemini_rate_limited: "AI 가사 보정 실패 (요청 한도 초과 · 429) · 잠시 후 'AI 가사 보정'으로 다시 시도하세요",
    gemini_api_error: "AI 가사 보정 실패 (클라우드 AI API 오류) · 'AI 가사 보정'으로 다시 시도할 수 있습니다",
    no_valid_matches: "AI 가사 보정 실패 (가사 싱크 매칭 불가) · 'AI 가사 보정'으로 다시 시도할 수 있습니다",
  });

  function normalizeDeviceLabel(rawLabel) {
    if (!rawLabel || typeof rawLabel !== "string") return "";
    if (/gpu|cuda|dml|directml/i.test(rawLabel)) return "GPU";
    if (/cpu/i.test(rawLabel)) return "CPU";
    return "";
  }

  function isProgressMessageForJob(msg, activeJobId) {
    if (!activeJobId) return false;
    if (msg?.jobId !== undefined && msg?.jobId !== null && msg.jobId !== activeJobId) {
      return false;
    }
    return true;
  }

  function formatProgressMessage(msg) {
    if (!msg || typeof msg !== "object") return null;
    if (msg.type === "progress") {
      const baseLabel = STAGE_LABELS[msg.stage] || "작업 진행 중…";
      const deviceLabel = normalizeDeviceLabel(msg.deviceLabel);
      const label = deviceLabel ? `${baseLabel} [${deviceLabel}]` : baseLabel;
      const percent = msg.percent !== undefined ? msg.percent : 0;
      return { kind: "progress", label, percent };
    }
    if (msg.type === "segment") {
      return { kind: "progress", label: `가사 수신 중… (${msg.id})`, percent: 0.9 };
    }
    if (msg.type === "error") {
      return { kind: "error", message: msg.message };
    }
    return null;
  }

  function formatAlignFallbackMessage(result) {
    const code = result?.errorCode;
    if (code && ALIGN_FALLBACK_MESSAGES[code]) {
      return ALIGN_FALLBACK_MESSAGES[code];
    }
    const detail = result?.errorMessage || result?.errorDetail?.split("\n")[0] || "알 수 없는 오류";
    return `AI 가사 보정 실패: ${detail}`;
  }

  function buildOpeningPromptHint(embeddedLyricsLines) {
    if (!Array.isArray(embeddedLyricsLines) || embeddedLyricsLines.length === 0) {
      return null;
    }
    const openingHint = embeddedLyricsLines
      .map((line) => (typeof line === "string" ? line.trim() : ""))
      .filter((line) => line && !/^[\[\(].*[\]\)]$/.test(line))
      .slice(0, 4)
      .join(" ")
      .slice(0, 120)
      .trim();
    return openingHint || null;
  }

  function resolveAdaptiveBeamSize({
    explicitBeamSize = undefined,
    isAuto = false,
    autoAnalyzeMode = "off",
    geminiApiKey = "",
    hasPlainLyrics = false
  } = {}) {
    if (explicitBeamSize !== undefined) {
      return explicitBeamSize;
    }
    const willAutoAlign = Boolean(
      isAuto && autoAnalyzeMode === "align" && String(geminiApiKey || "").trim()
    );
    return (willAutoAlign || Boolean(hasPlainLyrics)) ? 2 : 3;
  }

  function resolvePersistedPlainLyrics(
    embeddedLyricsLines,
    plainLyricsSource,
    officialLyricsLines,
    officialPlainSource = "lrclib_cached"
  ) {
    if (Array.isArray(embeddedLyricsLines) && embeddedLyricsLines.length > 0) {
      return {
        lines: embeddedLyricsLines,
        source: plainLyricsSource || "embedded_plain"
      };
    }
    if (Array.isArray(officialLyricsLines) && officialLyricsLines.length > 0) {
      return {
        lines: officialLyricsLines,
        source: officialPlainSource || "lrclib_cached"
      };
    }
    return { lines: null, source: null };
  }

  function resolveSyncPlan({
    settings = {},
    embeddedLyricsLines = null,
    plainLyricsSource = null,
    skipForcedAlign = false,
    lyricsCore = defaultLyricsCore
  } = {}) {
    const cleanPlainLines = lyricsCore.normalizePlainLyricsLines(embeddedLyricsLines);
    const sttEngine = settings?.sttEngine || "whisper";

    if (sttEngine === "gemini") {
      return {
        mode: "gemini",
        alignLyricsLines: [],
        plainLyricsSource: plainLyricsSource || null,
        allowLrclibPreLookup: false
      };
    }
    if (skipForcedAlign) {
      return {
        mode: "whisper",
        alignLyricsLines: [],
        plainLyricsSource: plainLyricsSource || null,
        allowLrclibPreLookup: false
      };
    }
    if (cleanPlainLines.length > 0) {
      return {
        mode: "forced_align",
        alignLyricsLines: cleanPlainLines,
        plainLyricsSource: plainLyricsSource || null,
        allowLrclibPreLookup: false
      };
    }
    return {
      mode: "whisper_or_prelookup",
      alignLyricsLines: [],
      plainLyricsSource: null,
      allowLrclibPreLookup: settings?.lrclibPreLookup !== false
    };
  }

  class LyricsJobManager {
    constructor(state, player, lyricsViewer, settingsView, callbacks = {}, runtime = {}) {
      this.state = state;
      this.player = player;
      this.lyricsViewer = lyricsViewer;
      this.settingsView = settingsView;
      this.callbacks = callbacks; // { persistLyricsSoon, persistLyricsImmediately, updateAlignButtonState, ... }

      this.doc = runtime.doc || (typeof document !== "undefined" ? document : null);
      this.api = runtime.api || (root && root.lyricsPlayer) || null;
      this.lyricsCore = runtime.lyricsCore || defaultLyricsCore;
      this.alertFn = runtime.alertFn || (typeof alert === "function" ? (msg) => alert(msg) : () => {});

      this.analyzeButton = this._q("#analyzeButton");
      this.cancelButton = this._q("#cancelButton");
      this.alignButton = this._q("#alignButton");
      this.mainCancelButton = this._q("#mainCancelButton");
      this.mainAlignButton = this._q("#mainAlignButton");
      this.trackStatus = this._q("#trackStatus");

      this.transcriptionProgress = this._q("#transcriptionProgress");
      this.progressLabel = this._q("#progressLabel");
      this.progressBar = this._q("#progressBar");
      this.mainTranscriptionProgress = this._q("#mainTranscriptionProgress");
      this.mainProgressLabel = this._q("#mainProgressLabel");
      this.mainProgressBar = this._q("#mainProgressBar");

      this.jobSeq = 0;
      this.activeJobId = null;
      this.activeTrackKey = null;
      this.devBatchActive = false;
      this.devBatchCancelled = false;
      this.devBatchJobId = null;
      this.devBatchProgressCallback = null;

      this._initEvents();
    }

    _q(selector) {
      return this.doc?.querySelector ? this.doc.querySelector(selector) : null;
    }

    _setTrackStatus(text) {
      if (this.trackStatus) {
        const next = text || "";
        this.trackStatus.textContent = next;
        this.trackStatus.title = next;
      }
    }

    _initEvents() {
      if (this.analyzeButton) {
        this.analyzeButton.addEventListener("click", () => this.handleAnalyzeClick());
      }
      [this.cancelButton, this.mainCancelButton].forEach((btn) => {
        if (btn) btn.addEventListener("click", () => this.handleCancelClick());
      });
      [this.alignButton, this.mainAlignButton].forEach((btn) => {
        if (btn) btn.addEventListener("click", () => this.handleAlignClick());
      });

      // 백엔드 진행 상태 리스너 연동
      if (this.api?.onTranscriptionProgress) {
        this.api.onTranscriptionProgress((msg) => {
          this._handleTranscriptionProgress(msg);
        });
      }
    }

    _handleTranscriptionProgress(msg) {
      if (this.devBatchActive && this.devBatchJobId && isProgressMessageForJob(msg, this.devBatchJobId)) {
        const batchAction = formatProgressMessage(msg);
        if (batchAction?.kind === "progress") {
          this.devBatchProgressCallback?.(batchAction);
        }
        return;
      }
      if (!isProgressMessageForJob(msg, this.activeJobId)) {
        return;
      }
      const action = formatProgressMessage(msg);
      if (!action) return;

      if (action.kind === "progress") {
        this.showProgress(action.label, action.percent);
      } else if (action.kind === "error") {
        this.hideProgress();
        if (!this.activeTrackKey || this.state.track?.cacheKey === this.activeTrackKey) {
          this._setTrackStatus(`오류: ${action.message}`);
        }
      }
    }

    _resolveTrackDuration(track) {
      const playerDur = this.player?.getDuration?.();
      if (Number.isFinite(playerDur) && playerDur > 0) return playerDur;
      const metaDur = Number(track?.duration);
      return Number.isFinite(metaDur) && metaDur > 0 ? metaDur : null;
    }

    _isCurrentJob(jobId, trackKey) {
      return this.activeJobId === jobId && Boolean(this.state.track && this.state.track.cacheKey === trackKey);
    }

    markTrackEdited(trackKey) {
      if (!trackKey) return;
      if (!this.state.trackEditRevisions || typeof this.state.trackEditRevisions !== "object") {
        this.state.trackEditRevisions = {};
      }
      this.state.trackEditRevisions[trackKey] = (this.state.trackEditRevisions[trackKey] || 0) + 1;
    }

    getTrackEditRevision(trackKey) {
      if (!trackKey || !this.state.trackEditRevisions || typeof this.state.trackEditRevisions !== "object") {
        return 0;
      }
      return this.state.trackEditRevisions[trackKey] || 0;
    }

    _restorePendingQualityIfSameTrack(trackKey) {
      const snap = this._pendingQualityRestore;
      if (!snap || snap.trackKey !== trackKey) return;
      this._pendingQualityRestore = null;
      if (
        this.state.track?.cacheKey === trackKey &&
        Array.isArray(this.state.lyrics) &&
        this.state.lyrics.length > 0
      ) {
        this.state.lastAlignmentQuality = snap.lastAlignmentQuality;
        this.state.syncReviewed = snap.syncReviewed;
        this.state.alignmentNoticeDismissedTrackKey = snap.alignmentNoticeDismissedTrackKey;
        this.callbacks.updateTrackStatusBadge?.();
        this.callbacks.updateAlignmentNotice?.();
      }
    }

    _finishJobIfCurrent(jobId) {
      if (this.activeJobId !== jobId) return;
      this.activeJobId = null;
      this.activeTrackKey = null;
      this.state.isTranscribing = false;
      this.state.isAutoAnalyzing = false;
      this.hideProgress();
      this._setTranscribingUI(false);
      this.callbacks.updateAlignmentNotice?.();
    }

    async _saveBackgroundResult(targetTrack, lyrics, embeddedPlainLyrics, source, plainLyricsSource = null, { quiet = false } = {}) {
      if (!targetTrack?.cacheKey || !Array.isArray(lyrics) || lyrics.length === 0) {
        return false;
      }
      const payload = {
        track: targetTrack,
        lyrics,
        syncOffset: 0,
        embeddedPlainLyrics: embeddedPlainLyrics || null,
        plainLyricsSource: plainLyricsSource || null,
        syncReviewed: false,
        metadata: { source }
      };
      try {
        let saveRes;
        if (this.callbacks.persistLyricsImmediately) {
          saveRes = await this.callbacks.persistLyricsImmediately(payload);
        } else if (this.api?.saveCachedLyrics) {
          saveRes = await this.api.saveCachedLyrics(payload);
        }
        if (saveRes && saveRes.ok === false) {
          console.warn("[JobManager] Failed to persist background job result:", saveRes.error || "save_failed");
          return false;
        }
        if (!quiet) {
          console.log(`[JobManager] Background job completed for switched track (${targetTrack.title}); saved safely to original track cache.`);
        }
        return true;
      } catch (err) {
        console.warn("[JobManager] Failed to persist background job result:", err);
        return false;
      }
    }

    _setTranscribingUI(isTranscribing) {
      const analyzeButtons = [this.analyzeButton];
      const cancelButtons = [this.cancelButton, this.mainCancelButton];
      const alignButtons = [this.alignButton, this.mainAlignButton];

      if (isTranscribing) {
        analyzeButtons.forEach((btn) => {
          if (btn) btn.style.display = "none";
        });
        cancelButtons.forEach((btn) => {
          if (btn) {
            btn.style.display = "";
            btn.disabled = false;
          }
        });
        alignButtons.forEach((btn) => {
          if (btn) {
            btn.disabled = true;
            btn.classList?.remove?.("align-suggested");
          }
        });
        if (this.callbacks.updateAnalyzeButtonState) this.callbacks.updateAnalyzeButtonState();
      } else {
        cancelButtons.forEach((btn) => {
          if (btn) {
            btn.style.display = "none";
            btn.disabled = true;
          }
        });
        analyzeButtons.forEach((btn) => {
          if (btn) {
            btn.style.display = "";
            btn.disabled = !this.state.track;
          }
        });
        if (this.callbacks.updateAnalyzeButtonState) this.callbacks.updateAnalyzeButtonState();
        if (this.callbacks.updateAlignButtonState) this.callbacks.updateAlignButtonState();
      }

      if (this.callbacks.updateVocalIsolationChipUI) this.callbacks.updateVocalIsolationChipUI();
      if (this.callbacks.updateTrackStatusBadge) this.callbacks.updateTrackStatusBadge();
    }

    showProgress(label, percent) {
      const clamped = Math.min(Math.max(percent || 0, 0), 1);
      const widthPct = `${clamped * 100}%`;
      const pctNum = Math.round(clamped * 100);
      const displayText = pctNum > 0 && pctNum < 100 ? `${label} (${pctNum}%)` : label;

      const panels = [
        [this.transcriptionProgress, this.progressLabel, this.progressBar],
        [this.mainTranscriptionProgress, this.mainProgressLabel, this.mainProgressBar],
      ];
      for (const [wrap, labelEl, barEl] of panels) {
        if (wrap) wrap.style.display = "block";
        if (labelEl) labelEl.textContent = displayText;
        if (barEl) barEl.style.width = widthPct;
      }
    }

    hideProgress() {
      const panels = [
        [this.transcriptionProgress, this.progressBar],
        [this.mainTranscriptionProgress, this.mainProgressBar],
      ];
      for (const [wrap, barEl] of panels) {
        if (wrap) wrap.style.display = "none";
        if (barEl) barEl.style.width = "0%";
      }
    }

    async cancelActiveJob({ silent = false } = {}) {
      const hadActive = Boolean(this.activeJobId || this.state.isTranscribing || this.state.isAutoAnalyzing);
      const prevTrackKey = this.activeTrackKey;

      // 곡 전환·사용자 취소 시 즉시 현재 작업 토큰과 UI 상태를 무효화해 경합 차단
      this.activeJobId = null;
      this.activeTrackKey = null;
      this.state.isTranscribing = false;
      this.state.isAutoAnalyzing = false;

      this._restorePendingQualityIfSameTrack(prevTrackKey);
      this._setTranscribingUI(false);
      this.hideProgress();
      if (!silent) {
        this._setTrackStatus("작업이 취소되었습니다.");
      }

      if (hadActive && !this.devBatchJobId && this.api?.cancelTranscription) {
        try {
          await this.api.cancelTranscription();
        } catch (err) {
          console.warn("[JobManager] cancelTranscription failed:", err);
        }
      }
    }

    async handleAnalyzeClick({
      isAuto = false,
      expectedTrackKey = null,
      skipForcedAlign = false,
      autoAlignAfterFallback = false
    } = {}) {
      if (this.devBatchActive) {
        this.state.isAutoAnalyzing = false;
        return;
      }
      if (!this.state.track) {
        this.state.isAutoAnalyzing = false;
        return;
      }
      if (expectedTrackKey && this.state.track.cacheKey !== expectedTrackKey) {
        return;
      }
      if (this.state.isTranscribing) {
        return;
      }
      const trackIdentity = this.state.track.cacheKey || this.state.track.path;
      if (this.state.missingTrackKey && this.state.missingTrackKey === trackIdentity) {
        this.state.isAutoAnalyzing = false;
        this._setTrackStatus("원본 음원 파일을 찾을 수 없습니다.");
        this.callbacks.updateAlignmentNotice?.();
        return;
      }

      // Gemini API Engine 사용 시 API Key 필수 검증
      if (this.state.settings.sttEngine === "gemini" && (!this.state.settings.geminiApiKey || !this.state.settings.geminiApiKey.trim())) {
        this.state.isAutoAnalyzing = false;
        if (isAuto) {
          this._setTrackStatus("자동 분석 건너뜀: Gemini API Key가 설정되지 않았습니다.");
        } else {
          this.alertFn("Gemini API Engine을 사용하려면 설정에서 Gemini API Key를 입력해야 합니다.");
          this.settingsView?.open?.();
        }
        return;
      }

      // 작업 시작 시점의 대상 트랙/가사/설정을 스냅샷으로 고정해 곡 전환 오염 차단
      const targetTrack = {
        ...this.state.track,
        duration: this._resolveTrackDuration(this.state.track)
      };
      const originalTrackKey = targetTrack.cacheKey;
      const targetEmbeddedLyrics = Array.isArray(this.state.embeddedLyricsLines)
        ? [...this.state.embeddedLyricsLines]
        : null;
      const targetPlainLyricsSource = this.state.plainLyricsSource || null;
      const targetSettings = { ...(this.state.settings || {}) };

      const plan = resolveSyncPlan({
        settings: targetSettings,
        embeddedLyricsLines: targetEmbeddedLyrics,
        plainLyricsSource: targetPlainLyricsSource,
        skipForcedAlign,
        lyricsCore: this.lyricsCore
      });

      const jobId = ++this.jobSeq;
      this.activeJobId = jobId;
      this.activeTrackKey = originalTrackKey;
      this._pendingQualityRestore = {
        trackKey: originalTrackKey,
        lastAlignmentQuality: this.state.lastAlignmentQuality || null,
        syncReviewed: Boolean(this.state.syncReviewed),
        alignmentNoticeDismissedTrackKey: this.state.alignmentNoticeDismissedTrackKey || null
      };
      this.state.isTranscribing = true;
      this.state.isAutoAnalyzing = Boolean(isAuto);
      this.state.alignSuggestedTrackKey = null;
      this.state.lastAlignmentQuality = null;
      this.state.syncReviewed = false;
      this.state.lrclibMissedTrackKey = null;
      this.state.alignmentNoticeDismissedTrackKey = null;
      this.callbacks.updateAlignmentNotice?.();
      this._setTranscribingUI(true);

      const options = {
        ...targetSettings,
        jobId,
        skipForcedAlign: Boolean(skipForcedAlign),
        lrclibPreLookup: plan.allowLrclibPreLookup
      };
      if (plan.mode !== "gemini") {
        delete options.geminiApiKey;
      }

      if (plan.mode === "gemini") {
        this.showProgress("클라우드 AI에 음원 업로드 중…", 0.1);
        this._setTrackStatus("클라우드 AI 전사 준비 중…");
      } else if (plan.allowLrclibPreLookup) {
        this.showProgress("공식 가사 검색 중…", 0.05);
        this._setTrackStatus("공식 가사 확인 및 싱크 생성 중…");
      } else {
        this.showProgress("오디오 변환 중…", 0);
        this._setTrackStatus("가사 싱크 생성 중…");
      }

      const hasExplicitPlainLines = plan.alignLyricsLines.length > 0;
      if (hasExplicitPlainLines) {
        options.alignLyricsLines = plan.alignLyricsLines;
        if (plan.plainLyricsSource) {
          options.plainLyricsSource = plan.plainLyricsSource;
        }
      }

      options.initialPrompt = buildOpeningPromptHint(targetEmbeddedLyrics);
      options.beamSize = resolveAdaptiveBeamSize({
        explicitBeamSize: options.beamSize,
        isAuto,
        autoAnalyzeMode: targetSettings.autoAnalyzeMode,
        geminiApiKey: targetSettings.geminiApiKey,
        hasPlainLyrics: hasExplicitPlainLines
      });

      try {
        const result = await this.api?.startTranscription?.(targetTrack, options);
        const resolvedSource = result?.source || (
          plan.mode === "gemini"
            ? "gemini"
            : (plan.mode === "forced_align" ? "forced_align" : "whisper")
        );
        const persistedPlain = resolvePersistedPlainLyrics(
          targetEmbeddedLyrics,
          targetPlainLyricsSource,
          result?.officialLyricsLines,
          result?.plainLyricsSource || "lrclib_cached"
        );

        // 작업 중 다른 곡으로 전환되었거나 취소된 경우: 현재 화면 상태를 건드리지 않고 원곡 캐시만 안전 저장
        if (!this._isCurrentJob(jobId, originalTrackKey)) {
          if (!result?.cancelled && result?.ok && result.lyrics?.length > 0) {
            await this._saveBackgroundResult(
              targetTrack,
              result.lyrics,
              persistedPlain.lines,
              resolvedSource,
              persistedPlain.source
            );
          }
          return;
        }

        if (result?.cancelled) {
          this._restorePendingQualityIfSameTrack(originalTrackKey);
          this._finishJobIfCurrent(jobId);
          return;
        }

        if (result?.ok && result.lyrics?.length > 0) {
          this._pendingQualityRestore = null;
          if (persistedPlain.lines) {
            this.state.embeddedLyricsLines = persistedPlain.lines;
            this.state.plainLyricsSource = persistedPlain.source;
          }
          this.state.lyrics = result.lyrics;
          this.state.lyricsSource = resolvedSource;

          const alignmentQuality = resolvedSource === "forced_align"
            ? (this.lyricsCore?.summarizeForcedAlignmentIssues
              ? this.lyricsCore.summarizeForcedAlignmentIssues(result.lyrics, "forced_align", false).quality
              : (result.alignmentQuality || this.lyricsCore?.evaluateForcedAlignmentQuality?.(result.lyrics) || null))
            : null;
          this.state.lastAlignmentQuality = alignmentQuality;
          this.state.lrclibMissedTrackKey = (resolvedSource === "whisper" && result?.lrclibMissed && !skipForcedAlign)
            ? originalTrackKey
            : null;

          this.lyricsViewer?.setOffset?.(0, { silent: true });
          this.lyricsViewer?.render?.();
          this.lyricsViewer?.updateActive?.(this.player?.getCurrentTime?.(), this.player?.isPlaying?.());

          await (this.callbacks.persistLyricsImmediately
            ? this.callbacks.persistLyricsImmediately({
                track: targetTrack,
                lyrics: result.lyrics,
                syncOffset: 0,
                embeddedPlainLyrics: persistedPlain.lines,
                plainLyricsSource: persistedPlain.source,
                syncReviewed: false,
                metadata: { source: resolvedSource }
              })
            : Promise.resolve());

          if (!this._isCurrentJob(jobId, originalTrackKey)) {
            return;
          }

          if (this.callbacks.updateDeleteCacheButtonState) {
            this.callbacks.updateDeleteCacheButtonState();
          }
          this.callbacks.updateAlignmentNotice?.();

          if (resolvedSource === "forced_align") {
            this.state.alignSuggestedTrackKey = null;
            if (alignmentQuality?.isLowConfidence) {
              if (alignmentQuality.severity === "minor") {
                this._setTrackStatus(`가사 싱크 완료 (${result.lyrics.length}줄 · ${alignmentQuality.unresolvedIssueCount || 1}줄 확인 권장)`);
              } else {
                this._setTrackStatus(`가사 싱크 완료 (${result.lyrics.length}줄 · 정확도 확인 필요)`);
              }
            } else {
              const sourceLabel = this.lyricsCore?.resolvePlainLyricsSourceLabel
                ? this.lyricsCore.resolvePlainLyricsSourceLabel(persistedPlain.source)
                : "저장된 가사 텍스트";
              this._setTrackStatus(`가사 싱크 완료 (${result.lyrics.length}줄 · ${sourceLabel} 기준)`);
            }
            this._finishJobIfCurrent(jobId);
            return;
          }

          if (skipForcedAlign) {
            const hasGeminiKey = (targetSettings.geminiApiKey || "").trim().length > 0;
            if (autoAlignAfterFallback && hasGeminiKey) {
              await this._runAlignment({
                jobId,
                targetTrack,
                whisperLyrics: result.lyrics,
                embeddedLyricsLines: persistedPlain.lines,
                plainLyricsSource: persistedPlain.source,
                settings: targetSettings,
                fromAutoAnalyze: false
              });
              return;
            }
            if (hasGeminiKey) {
              this.state.alignSuggestedTrackKey = originalTrackKey;
              this._setTrackStatus(`AI 전사 완료 (${result.lyrics.length}줄) · AI 가사 보정 가능`);
            } else {
              this.state.alignSuggestedTrackKey = null;
              this._setTrackStatus(`AI 전사 완료 (${result.lyrics.length}줄) · 가사 편집 가능`);
            }
            this._finishJobIfCurrent(jobId);
            return;
          }

          if (isAuto && targetSettings.autoAnalyzeMode === "align") {
            if ((targetSettings.geminiApiKey || "").trim().length > 0) {
              await this._runAlignment({
                jobId,
                targetTrack,
                whisperLyrics: result.lyrics,
                embeddedLyricsLines: persistedPlain.lines,
                plainLyricsSource: persistedPlain.source,
                settings: targetSettings,
                fromAutoAnalyze: true
              });
              return;
            }
            this.state.alignSuggestedTrackKey = null;
            this._setTrackStatus(`AI 전사 완료 (${result.lyrics.length}줄) · API 키 미설정`);
            this._finishJobIfCurrent(jobId);
            return;
          }

          if ((targetSettings.geminiApiKey || "").trim().length > 0) {
            this.state.alignSuggestedTrackKey = originalTrackKey;
            this._setTrackStatus(`AI 전사 완료 (${result.lyrics.length}줄) · AI 가사 보정 가능`);
          } else {
            this.state.alignSuggestedTrackKey = null;
            this._setTrackStatus(`AI 전사 완료 (${result.lyrics.length}줄).`);
          }
          this._finishJobIfCurrent(jobId);
          return;
        }

        if (result?.errorCode === "file_not_found") {
          this.state.missingTrackKey = originalTrackKey || targetTrack.path;
          this._setTrackStatus("원본 음원 파일을 찾을 수 없습니다.");
          this.callbacks.updateTrackStatusBadge?.();
          this.callbacks.updateAlignmentNotice?.();
          this._finishJobIfCurrent(jobId);
          return;
        }

        if (result?.ok && result.lyrics?.length === 0) {
          this._restorePendingQualityIfSameTrack(originalTrackKey);
          this._setTrackStatus("AI 전사 결과가 없습니다. 설정이나 음원 파일을 확인하세요.");
        } else {
          this._restorePendingQualityIfSameTrack(originalTrackKey);
          console.error("[JobManager] Transcription failed:", result?.error);
          this._setTrackStatus(`AI 전사 실패: ${result?.error || "알 수 없는 오류"}`);
        }
      } catch (err) {
        console.error("[JobManager] Transcription exception:", err);
        if (this._isCurrentJob(jobId, originalTrackKey)) {
          this._restorePendingQualityIfSameTrack(originalTrackKey);
          this._setTrackStatus(`AI 전사 실패: ${err?.message || "알 수 없는 오류"}`);
        }
      } finally {
        this._finishJobIfCurrent(jobId);
      }
    }

    async handleCancelClick() {
      [this.cancelButton, this.mainCancelButton].forEach((btn) => {
        if (btn) btn.disabled = true;
      });
      await this.cancelActiveJob({ silent: false });
    }

    async handleAlignClick() {
      if (this.devBatchActive) {
        return;
      }
      if (!this.state.track || this.state.lyrics.length === 0) {
        this._setTrackStatus("AI 가사 보정할 가사가 없습니다. 먼저 가사를 생성하세요.");
        return;
      }
      if (this.state.isTranscribing) {
        return;
      }
      const trackIdentity = this.state.track.cacheKey || this.state.track.path;
      if (this.state.missingTrackKey && this.state.missingTrackKey === trackIdentity) {
        this.state.isAutoAnalyzing = false;
        this._setTrackStatus("원본 음원 파일을 찾을 수 없습니다.");
        this.callbacks.updateAlignmentNotice?.();
        return;
      }

      const apiKey = this.state.settings.geminiApiKey || "";
      if (!apiKey.trim()) {
        this._setTrackStatus("설정에서 클라우드 AI API 키를 입력해주세요.");
        this.settingsView?.open?.();
        return;
      }

      const targetTrack = {
        ...this.state.track,
        duration: this._resolveTrackDuration(this.state.track)
      };
      const whisperLyrics = this.state.lyrics.map((line) => ({ ...line }));
      const embeddedLyricsLines = Array.isArray(this.state.embeddedLyricsLines)
        ? [...this.state.embeddedLyricsLines]
        : null;
      const plainLyricsSource = this.state.plainLyricsSource || null;
      const settings = { ...(this.state.settings || {}) };

      const jobId = ++this.jobSeq;
      this.activeJobId = jobId;
      this.activeTrackKey = targetTrack.cacheKey;

      await this._runAlignment({
        jobId,
        targetTrack,
        whisperLyrics,
        embeddedLyricsLines,
        plainLyricsSource,
        settings,
        fromAutoAnalyze: false
      });
    }

    async _runAlignment({ jobId, targetTrack, whisperLyrics, embeddedLyricsLines, plainLyricsSource = null, settings, fromAutoAnalyze = false }) {
      const originalTrackKey = targetTrack.cacheKey;
      if (!this._isCurrentJob(jobId, originalTrackKey)) {
        return;
      }

      this.state.isTranscribing = true;
      this.state.alignSuggestedTrackKey = null;
      this._setTranscribingUI(true);
      this.showProgress("AI 가사 보정 준비 중…", 0.2);
      this._setTrackStatus(
        fromAutoAnalyze
          ? "AI 전사 완료 · AI 가사 보정 중…"
          : "AI 가사 보정 중…"
      );

      try {
        const result = await this.api?.alignLyrics?.({
          jobId,
          track: targetTrack,
          whisperLyrics,
          settings,
          embeddedLyricsLines: embeddedLyricsLines || null,
          plainLyricsSource: plainLyricsSource || null
        });

        const {
          lines: persistedPlainLyrics,
          source: persistedPlainLyricsSource
        } = resolvePersistedPlainLyrics(embeddedLyricsLines, plainLyricsSource, result?.officialLyricsLines);

        if (!this._isCurrentJob(jobId, originalTrackKey)) {
          if (!result?.cancelled && result?.ok && result.source === "gemini" && result.lyrics?.length > 0) {
            await this._saveBackgroundResult(
              targetTrack,
              result.lyrics,
              persistedPlainLyrics,
              "gemini_align",
              persistedPlainLyricsSource
            );
          }
          return;
        }

        if (result?.cancelled) {
          return;
        }

        if (result?.ok && result.lyrics?.length > 0) {
          if (persistedPlainLyrics) {
            this.state.embeddedLyricsLines = persistedPlainLyrics;
            this.state.plainLyricsSource = persistedPlainLyricsSource;
          }
          this.state.lyrics = result.lyrics;
          this.state.lyricsSource = result.warning === "fallback_to_whisper" ? "whisper" : "gemini_align";
          this.lyricsViewer?.setOffset?.(0, { silent: true });

          if (result.warning === "fallback_to_whisper") {
            console.warn(
              `[Aligner] Fallback to whisper active (stage=${result.failureStage}, code=${result.errorCode}):\n`,
              result.errorDetail
            );
            this.state.alignSuggestedTrackKey = originalTrackKey;
            this._setTrackStatus(formatAlignFallbackMessage(result));
            if ((!embeddedLyricsLines || embeddedLyricsLines.length === 0) && persistedPlainLyrics && this.callbacks.persistLyricsImmediately) {
              await this.callbacks.persistLyricsImmediately({
                track: targetTrack,
                lyrics: result.lyrics,
                syncOffset: 0,
                embeddedPlainLyrics: persistedPlainLyrics,
                plainLyricsSource: persistedPlainLyricsSource,
                syncReviewed: false,
                metadata: { source: "whisper" }
              });
              if (!this._isCurrentJob(jobId, originalTrackKey)) {
                return;
              }
            }
          } else {
            const sourceLabel = this.lyricsCore?.resolvePlainLyricsSourceLabel
              ? this.lyricsCore.resolvePlainLyricsSourceLabel(result.lyricsSource)
              : (result.lyricsSource === "embedded" ? "내장 가사" : "웹 가사");
            this._setTrackStatus(`AI 가사 보정 완료 (${result.lyrics.length}줄 · ${sourceLabel} 기준)`);
            await (this.callbacks.persistLyricsImmediately
              ? this.callbacks.persistLyricsImmediately({
                  track: targetTrack,
                  lyrics: result.lyrics,
                  syncOffset: 0,
                  embeddedPlainLyrics: persistedPlainLyrics,
                  plainLyricsSource: persistedPlainLyricsSource,
                  syncReviewed: false,
                  metadata: { source: "gemini_align" }
                })
              : Promise.resolve());
            if (!this._isCurrentJob(jobId, originalTrackKey)) {
              return;
            }
          }

          this.lyricsViewer?.render?.();
          this.lyricsViewer?.updateActive?.(this.player?.getCurrentTime?.(), this.player?.isPlaying?.());
          if (this.callbacks.updateDeleteCacheButtonState) {
            this.callbacks.updateDeleteCacheButtonState();
          }
        } else {
          console.error("[JobManager] Alignment failed:", result?.error);
          this.state.alignSuggestedTrackKey = originalTrackKey;
          this._setTrackStatus(`AI 가사 보정 실패: ${result?.error || "알 수 없는 오류"}`);
        }
      } catch (error) {
        console.error("[JobManager] Alignment exception:", error);
        if (this._isCurrentJob(jobId, originalTrackKey)) {
          this.state.alignSuggestedTrackKey = originalTrackKey;
          this._setTrackStatus(`AI 가사 보정 실패: ${error.message}`);
        }
      } finally {
        this._finishJobIfCurrent(jobId);
      }
    }

    async cancelDevBatchForcedAlign() {
      if (!this.devBatchActive) return;
      this.devBatchCancelled = true;
      this.devBatchJobId = null;
      this.devBatchProgressCallback = null;
      if (this.api?.cancelTranscription) {
        try {
          await this.api.cancelTranscription();
        } catch (err) {
          console.warn("[JobManager] cancelDevBatchForcedAlign failed:", err);
        }
      }
    }

    async runDevBatchForcedAlign(tracks, callbacks = {}) {
      if (this.devBatchActive) return null;
      const queue = Array.isArray(tracks) ? tracks.filter((t) => t && t.path) : [];
      const summary = {
        total: queue.length,
        synced: 0,
        lowConfidence: 0,
        skipped: 0,
        failed: 0,
        cancelled: false,
        rows: []
      };
      if (queue.length === 0) {
        callbacks.onFinish?.(summary);
        return summary;
      }

      // 더블클릭 레이스 차단을 위해 await 이전에 동기적으로 활성 플래그 설정
      this.devBatchActive = true;
      this.devBatchCancelled = false;
      this.devBatchJobId = null;
      this.devBatchProgressCallback = null;
      this.state.isDevBatchAligning = true;

      const lyricsSourceEnum = this.lyricsCore?.LYRICS_SOURCE || {};
      const forcedAlignSource = lyricsSourceEnum.FORCED_ALIGN || "forced_align";
      const lrclibCachedSource = lyricsSourceEnum.LRCLIB_CACHED || "lrclib_cached";

      try {
        await this.cancelActiveJob({ silent: true });
        if (this.devBatchCancelled) {
          summary.cancelled = true;
          return summary;
        }

        for (let i = 0; i < queue.length; i += 1) {
          if (this.devBatchCancelled) {
            summary.cancelled = true;
            break;
          }
          const targetTrack = { ...queue[i] };
          const title =
            this.lyricsCore?.resolveTrackMeta?.(targetTrack)?.title ||
            targetTrack.title ||
            targetTrack.fileName ||
            targetTrack.path;
          const isEditingActiveTrack = () =>
            Boolean(
              this.state.editMode &&
              targetTrack.cacheKey &&
              this.state.track?.cacheKey === targetTrack.cacheKey
            );

          callbacks.onTrackStart?.({ index: i, total: queue.length, track: targetTrack, title });

          if (isEditingActiveTrack()) {
            summary.skipped += 1;
            summary.rows.push({
              track: title,
              status: "skipped",
              reason: "editing_active_track",
              lines: 0,
              avgConf: "-"
            });
            callbacks.onTrackComplete?.({ index: i, total: queue.length, track: targetTrack, summary });
            continue;
          }

          let cached = null;
          if (this.api?.loadCachedLyrics) {
            try {
              cached = await this.api.loadCachedLyrics(targetTrack);
            } catch (err) {
              console.warn(`[JobManager] Dev batch loadCachedLyrics failed (${title}):`, err);
              cached = null;
            }
          }
          if (this.devBatchCancelled) {
            summary.cancelled = true;
            break;
          }

          const extracted = this.lyricsCore?.extractPlainLyricsForForcedAlign
            ? this.lyricsCore.extractPlainLyricsForForcedAlign(cached)
            : { lines: [], source: null };

          const startEditRevision = this.getTrackEditRevision(targetTrack.cacheKey);
          const jobId = ++this.jobSeq;
          this.devBatchJobId = jobId;
          this.devBatchProgressCallback = (action) => {
            callbacks.onTrackProgress?.({
              index: i,
              total: queue.length,
              track: targetTrack,
              title,
              action
            });
          };

          let res;
          try {
            res = await this.api.startTranscription(targetTrack, {
              model: this.state.settings?.model || "small",
              whisperDevice: this.state.settings?.whisperDevice || "auto",
              language: this.state.settings?.language || null,
              beamSize: 2,
              forcedAlignOnly: true,
              alignLyricsLines: extracted.lines,
              plainLyricsSource: extracted.source,
              lrclibPreLookup: this.state.settings?.lrclibPreLookup !== false,
              jobId
            });
          } catch (err) {
            res = { ok: false, error: err?.message || "unknown_error" };
          } finally {
            this.devBatchJobId = null;
            this.devBatchProgressCallback = null;
          }

          if (this.devBatchCancelled || res?.cancelled) {
            summary.cancelled = true;
            break;
          }

          if (res?.skipped) {
            summary.skipped += 1;
            summary.rows.push({
              track: title,
              status: "skipped",
              reason: res.reason || "no_plain_lyrics",
              lines: 0,
              avgConf: "-"
            });
            callbacks.onTrackComplete?.({ index: i, total: queue.length, track: targetTrack, summary });
            continue;
          }

          if (!res?.ok || !Array.isArray(res.lyrics) || res.lyrics.length === 0) {
            summary.failed += 1;
            summary.rows.push({
              track: title,
              status: "failed",
              reason: res?.errorCode || res?.error || "error",
              lines: 0,
              avgConf: "-"
            });
            callbacks.onTrackComplete?.({ index: i, total: queue.length, track: targetTrack, summary });
            continue;
          }

          const editedDuringJob = this.getTrackEditRevision(targetTrack.cacheKey) !== startEditRevision;
          if (isEditingActiveTrack() || editedDuringJob) {
            summary.skipped += 1;
            summary.rows.push({
              track: title,
              status: "skipped",
              reason: isEditingActiveTrack() ? "editing_active_track" : "manual_edit_protected",
              lines: 0,
              avgConf: "-"
            });
            callbacks.onTrackComplete?.({ index: i, total: queue.length, track: targetTrack, summary });
            continue;
          }

          const persistedPlain = resolvePersistedPlainLyrics(
            extracted.lines,
            extracted.source,
            res.officialLyricsLines,
            lrclibCachedSource
          );
          const quality = this.lyricsCore?.summarizeForcedAlignmentIssues
            ? this.lyricsCore.summarizeForcedAlignmentIssues(res.lyrics, forcedAlignSource, false).quality
            : (res.alignmentQuality ||
              (this.lyricsCore?.evaluateForcedAlignmentQuality
                ? this.lyricsCore.evaluateForcedAlignmentQuality(res.lyrics)
                : null));

          const saved = await this._saveBackgroundResult(
            targetTrack,
            res.lyrics,
            persistedPlain.lines,
            forcedAlignSource,
            persistedPlain.source,
            { quiet: true }
          );
          if (!saved) {
            summary.failed += 1;
            summary.rows.push({
              track: title,
              status: "failed",
              reason: "cache_save_failed",
              lines: 0,
              avgConf: "-"
            });
            callbacks.onTrackComplete?.({ index: i, total: queue.length, track: targetTrack, summary });
            continue;
          }

          if (Boolean(targetTrack.cacheKey && this.state.track?.cacheKey === targetTrack.cacheKey) && !this.state.editMode) {
            this.state.lyrics = res.lyrics;
            this.state.syncOffset = 0;
            this.state.lyricsSource = forcedAlignSource;
            this.state.embeddedLyricsLines = persistedPlain.lines;
            this.state.plainLyricsSource = persistedPlain.source;
            this.state.syncReviewed = false;
            this.state.lastAlignmentQuality = quality;
            this.state.alignmentNoticeDismissedTrackKey = null;
            this.lyricsViewer?.setOffset?.(0, { silent: true });
            this.lyricsViewer?.render?.();
            this.lyricsViewer?.updateActive?.(this.player?.getCurrentTime?.(), this.player?.isPlaying?.());
            this.callbacks.updateTrackStatusBadge?.();
            this.callbacks.updateAnalyzeButtonState?.();
            this.callbacks.updateAlignButtonState?.();
            this.callbacks.updateAlignmentNotice?.();
            this.callbacks.updateDeleteCacheButtonState?.();
          }

          if (quality?.isLowConfidence) {
            summary.lowConfidence += 1;
          } else {
            summary.synced += 1;
          }
          summary.rows.push({
            track: title,
            status: quality?.isLowConfidence ? "warning" : "synced",
            reason: quality?.reason || "ok",
            lines: res.lyrics.length,
            avgConf: quality?.avgConfidence ?? "-"
          });
          callbacks.onTrackComplete?.({ index: i, total: queue.length, track: targetTrack, summary });
        }
      } finally {
        this.devBatchJobId = null;
        this.devBatchProgressCallback = null;
        this.devBatchActive = false;
        this.devBatchCancelled = false;
        this.state.isDevBatchAligning = false;
        callbacks.onFinish?.(summary);
      }

      return summary;
    }
  }

  const exportsObj = {
    LyricsJobManager,
    STAGE_LABELS,
    ALIGN_FALLBACK_MESSAGES,
    normalizeDeviceLabel,
    isProgressMessageForJob,
    formatProgressMessage,
    formatAlignFallbackMessage,
    buildOpeningPromptHint,
    resolveAdaptiveBeamSize,
    resolvePersistedPlainLyrics,
    resolveSyncPlan
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = exportsObj;
  }

  if (root) {
    root.LyricsJobManager = LyricsJobManager;
    root.lyricsJobHelpers = {
      STAGE_LABELS,
      ALIGN_FALLBACK_MESSAGES,
      normalizeDeviceLabel,
      isProgressMessageForJob,
      formatProgressMessage,
      formatAlignFallbackMessage,
      buildOpeningPromptHint,
      resolveAdaptiveBeamSize,
      resolvePersistedPlainLyrics,
      resolveSyncPlan
    };
  }
})(typeof window !== "undefined" ? window : globalThis);
