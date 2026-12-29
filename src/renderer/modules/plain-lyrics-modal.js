(function attachPlainLyricsModal(root) {
  const defaultLyricsCore =
    (root && root.lyricsCore) ||
    (typeof require === "function" ? require("../../shared/lyrics-core") : null);

  function stripLrcTimestampsToPlainLines(rawText) {
    return String(rawText || "")
      .split(/\r?\n/)
      .map((line) => line.replace(/\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]/g, "").trim())
      .filter(Boolean);
  }

  class PlainLyricsModal {
    constructor(state, callbacks = {}, runtime = {}) {
      this.state = state;
      this.callbacks = callbacks;
      this.doc = runtime.doc || (typeof document !== "undefined" ? document : null);
      this.api = runtime.api || (root && root.lyricsPlayer) || null;
      this.lyricsCore = runtime.lyricsCore || defaultLyricsCore;
      this.alertFn = runtime.alertFn || (typeof alert === "function" ? (msg) => alert(msg) : () => {});

      this.modal = this._q("#plainLyricsModal");
      this.sourceHint = this._q("#plainLyricsSourceHint");
      this.textarea = this._q("#plainLyricsTextarea");
      this.lineCountLabel = this._q("#plainLyricsLineCount");
      this.alsoEmbedCheckbox = this._q("#plainLyricsAlsoEmbed");
      this.closeBtn = this._q("#closePlainLyricsBtn");
      this.saveOnlyBtn = this._q("#savePlainLyricsOnlyBtn");
      this.saveAndAlignBtn = this._q("#saveAndAlignPlainLyricsBtn");
      this.mainTriggerBtn = this._q("#mainPlainLyricsButton");
      this.editTriggerBtn = this._q("#editPlainLyricsButton");

      this._initEvents();
    }

    _q(selector) {
      return this.doc?.querySelector ? this.doc.querySelector(selector) : null;
    }

    _initEvents() {
      [this.mainTriggerBtn, this.editTriggerBtn].forEach((btn) => {
        if (btn) btn.addEventListener("click", () => this.open());
      });

      if (this.closeBtn) {
        this.closeBtn.addEventListener("click", () => this.close());
      }

      if (this.modal?.addEventListener) {
        this.modal.addEventListener("click", (e) => {
          if (e.target === this.modal) {
            this.close();
          }
        });
      }

      if (this.textarea) {
        this.textarea.addEventListener("input", () => this._updateLineCount());
      }

      if (this.saveOnlyBtn) {
        this.saveOnlyBtn.addEventListener("click", () => this.handleSave({ runForcedAlign: false }));
      }

      if (this.saveAndAlignBtn) {
        this.saveAndAlignBtn.addEventListener("click", () => this.handleSave({ runForcedAlign: true }));
      }
    }

    setEnabled(enabled) {
      const disabled = !enabled || Boolean(this.state?.isTranscribing);
      [this.mainTriggerBtn, this.editTriggerBtn].forEach((btn) => {
        if (btn) btn.disabled = disabled;
      });
    }

    _updateLineCount() {
      if (!this.lineCountLabel) return;
      const lines = stripLrcTimestampsToPlainLines(this.textarea?.value || "");
      this.lineCountLabel.textContent = `유효 가사 ${lines.length}줄`;
    }

    open() {
      if (!this.state?.track || this.state.isTranscribing || !this.modal) {
        return;
      }

      const existingLines = Array.isArray(this.state.embeddedLyricsLines)
        ? this.state.embeddedLyricsLines
        : [];
      if (this.textarea) {
        this.textarea.value = existingLines.length > 0 ? existingLines.join("\n") : "";
      }
      if (this.alsoEmbedCheckbox) {
        this.alsoEmbedCheckbox.checked = false;
      }
      if (this.sourceHint) {
        if (existingLines.length > 0) {
          const sourceLabel = this.lyricsCore.resolvePlainLyricsSourceLabel(this.state.plainLyricsSource);
          this.sourceHint.textContent = `현재 저장된 가사 출처: ${sourceLabel} (${existingLines.length}줄)`;
        } else {
          this.sourceHint.textContent = "아직 저장된 가사 텍스트가 없습니다. 가사 전문을 붙여넣어 주세요.";
        }
      }

      this._updateLineCount();
      this.modal.showModal?.();
      this.textarea?.focus?.();
    }

    close() {
      this.modal?.close?.();
    }

    async handleSave({ runForcedAlign = false } = {}) {
      if (this._isSaving || !this.state?.track) {
        return false;
      }

      const lines = stripLrcTimestampsToPlainLines(this.textarea?.value || "");
      if (lines.length === 0) {
        this.alertFn("저장할 가사 텍스트를 한 줄 이상 입력해 주세요.");
        this.textarea?.focus?.();
        return false;
      }

      this._isSaving = true;
      try {
        const alsoEmbed = Boolean(this.alsoEmbedCheckbox?.checked);
        const targetTrack = this.state.track;
        const { LYRICS_SOURCE, buildPlainLyricsPlaceholderLines } = this.lyricsCore;
        const placeholderLines = buildPlainLyricsPlaceholderLines(lines);

        this.close();

        let nextPlainSource = LYRICS_SOURCE.USER_PLAIN;
        let embedSucceeded = false;
        if (alsoEmbed && this.api?.embedLyricsToFile) {
          try {
            const embedRes = await this.api.embedLyricsToFile({
              track: targetTrack,
              lyrics: placeholderLines,
              syncOffset: 0
            });
            if (embedRes?.ok) {
              nextPlainSource = LYRICS_SOURCE.EMBEDDED_PLAIN;
              embedSucceeded = true;
            } else {
              this.alertFn(`음원 태그 내장 실패 (${embedRes?.error || "알 수 없는 오류"}). 앱 캐시에는 가사 텍스트를 저장합니다.`);
            }
          } catch (err) {
            this.alertFn(`음원 태그 내장 오류 (${err.message}). 앱 캐시에는 가사 텍스트를 저장합니다.`);
          }
        }

        if (this.state.track !== targetTrack) {
          return false;
        }

        if (embedSucceeded) {
          this.callbacks.onEmbeddedSuccess?.();
        }

        // 기존 싱크 가사가 있으면 runForcedAlign 실패/취소 시 유실을 막기 위해 정렬 완료 전까지 가사·품질·검토 상태 보존
        const preserveSyncedLyrics = Array.isArray(this.state.lyrics) && this.state.lyrics.length > 0;

        this.state.embeddedLyricsLines = lines;
        this.state.plainLyricsSource = nextPlainSource;
        this.state.lrclibMissedTrackKey = null;

        if (!preserveSyncedLyrics) {
          this.state.lastAlignmentQuality = null;
          this.state.syncReviewed = false;
          this.state.alignmentNoticeDismissedTrackKey = null;
          this.state.lyrics = [];
          this.state.lyricsSource = nextPlainSource;
        }

        const cachePayload = preserveSyncedLyrics
          ? {
              track: targetTrack,
              lyrics: this.state.lyrics,
              syncOffset: this.state.syncOffset || 0,
              embeddedPlainLyrics: lines,
              plainLyricsSource: nextPlainSource,
              syncReviewed: Boolean(this.state.syncReviewed),
              metadata: { source: this.state.lyricsSource || "local" }
            }
          : {
              track: targetTrack,
              lyrics: placeholderLines,
              syncOffset: 0,
              embeddedPlainLyrics: lines,
              plainLyricsSource: nextPlainSource,
              syncReviewed: false,
              metadata: { source: nextPlainSource }
            };

        await (this.callbacks.persistLyricsImmediately
          ? this.callbacks.persistLyricsImmediately(cachePayload)
          : (this.api?.saveCachedLyrics ? this.api.saveCachedLyrics(cachePayload) : Promise.resolve()));

        if (this.state.track !== targetTrack) {
          return false;
        }

        this.callbacks.renderLyrics?.();
        this.callbacks.updateTrackStatusBadge?.();
        this.callbacks.updateActionButtonsState?.();
        this.callbacks.updateAlignmentNotice?.();
        this.callbacks.updateDeleteCacheButtonState?.();

        if (runForcedAlign) {
          await this.callbacks.runForcedAlignment?.(targetTrack.cacheKey);
        } else {
          this.callbacks.setTrackStatusText?.(`가사 텍스트 ${lines.length}줄 저장 완료 · '가사 싱크 맞추기' 가능`);
        }
        return true;
      } finally {
        this._isSaving = false;
      }
    }
  }

  const exportsObj = {
    PlainLyricsModal,
    stripLrcTimestampsToPlainLines
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = exportsObj;
  }

  if (root) {
    root.PlainLyricsModal = PlainLyricsModal;
    root.plainLyricsHelpers = exportsObj;
  }
})(typeof window !== "undefined" ? window : globalThis);
