(function attachLyricsCore(root) {
  function clampTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) {
      return 0;
    }

    return seconds;
  }

  function formatClock(seconds, showMs = false) {
    const safeSeconds = clampTime(seconds);
    const minutes = Math.floor(safeSeconds / 60);
    if (showMs) {
      const remainingSeconds = (safeSeconds % 60).toFixed(1).padStart(4, "0");
      return `${minutes}:${remainingSeconds}`;
    }
    const remainingSeconds = Math.floor(safeSeconds % 60).toString().padStart(2, "0");
    return `${minutes}:${remainingSeconds}`;
  }

  function formatLrcTimestamp(seconds) {
    const safeSeconds = clampTime(seconds);
    const minutes = Math.floor(safeSeconds / 60).toString().padStart(2, "0");
    const wholeSeconds = Math.floor(safeSeconds % 60).toString().padStart(2, "0");
    const centiseconds = Math.floor((safeSeconds % 1) * 100).toString().padStart(2, "0");
    return `${minutes}:${wholeSeconds}.${centiseconds}`;
  }

  function formatVttTimestamp(seconds) {
    const safeSeconds = clampTime(seconds);
    const hours = Math.floor(safeSeconds / 3600).toString().padStart(2, "0");
    const minutes = Math.floor((safeSeconds % 3600) / 60).toString().padStart(2, "0");
    const wholeSeconds = Math.floor(safeSeconds % 60).toString().padStart(2, "0");
    const milliseconds = Math.floor((safeSeconds % 1) * 1000).toString().padStart(3, "0");
    return `${hours}:${minutes}:${wholeSeconds}.${milliseconds}`;
  }

  function getActiveLineIndex(lyrics, time, syncOffset) {
    if (!lyrics || lyrics.length === 0) {
      return -1;
    }
    const adjustedTime = clampTime(time + syncOffset);

    // 첫 가사 시작 전인 경우 index 0 유지
    if (adjustedTime < lyrics[0].start) {
      return 0;
    }

    // 가사 start 시간을 기준으로 현재 재생 시간에 해당하는 가장 마지막 가사 index 탐색 (표준 LRC 싱크)
    for (let i = lyrics.length - 1; i >= 0; i--) {
      if (adjustedTime >= lyrics[i].start) {
        return i;
      }
    }

    return 0;
  }

  function serializeLrc(lyrics, syncOffset) {
    return lyrics
      .map((line) => {
        const timestamp = formatLrcTimestamp(line.start - syncOffset);
        return `[${timestamp}]${line.text || ""}`;
      })
      .join("\n");
  }

  function serializeVtt(lyrics, syncOffset) {
    const cues = lyrics.map((line, index) => {
      const start = formatVttTimestamp(line.start - syncOffset);
      const end = formatVttTimestamp(Math.max(line.end - syncOffset, line.start - syncOffset + 0.1));
      return `${index + 1}\n${start} --> ${end}\n${line.text || ""}`;
    });

    return `WEBVTT\n\n${cues.join("\n\n")}\n`;
  }

  function escapeHtml(str) {
    if (!str) return "";
    return str
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function parseTimeString(val) {
    if (!val || typeof val !== "string") return NaN;
    const trimmed = val.trim();
    if (!trimmed) return NaN;

    if (/^\d+(\.\d+)?$/.test(trimmed)) {
      return Number(trimmed);
    }

    const parts = trimmed.split(":");
    if (parts.length >= 2) {
      let seconds = 0;
      let multiplier = 1;
      for (let i = parts.length - 1; i >= 0; i--) {
        const num = Number(parts[i]);
        if (isNaN(num)) return NaN;
        seconds += num * multiplier;
        multiplier *= 60;
      }
      return seconds;
    }

    return NaN;
  }

  function adjustTimestamp(seconds, delta) {
    const current = Number.isFinite(seconds) ? seconds : 0;
    return Number(Math.max(0, current + delta).toFixed(3));
  }

  function parseFilenameTitle(rawTitle) {
    if (!rawTitle || typeof rawTitle !== "string") {
      return { title: "No track selected", artist: "-" };
    }
    const clean = rawTitle.replace(/\.(mp3|flac|m4a|wav|ogg|aac|opus|webm)$/i, "").trim();
    if (clean.includes(" - ")) {
      const parts = clean.split(" - ");
      const artist = parts[0].trim() || "-";
      const title = parts.slice(1).join(" - ").trim() || clean;
      return { title, artist };
    }
    return { title: clean || "No track selected", artist: "-" };
  }

  function resolveTrackMeta(trackOrTitle) {
    const empty = {
      title: "No track selected",
      artist: "-",
      album: "",
      albumArtist: "",
      trackNumber: null,
      totalTracks: null,
      discNumber: null,
      totalDiscs: null,
      year: "",
      genre: "",
      duration: null,
      codec: "",
      bitrate: "",
      sampleRate: "",
      fileName: ""
    };

    if (!trackOrTitle) return empty;

    if (typeof trackOrTitle === "string") {
      const parsed = parseFilenameTitle(trackOrTitle);
      return { ...empty, title: parsed.title, artist: parsed.artist, fileName: trackOrTitle };
    }

    const fallback = parseFilenameTitle(trackOrTitle.fileName || trackOrTitle.title);
    const hasRichMeta = Boolean(trackOrTitle.metadataLoaded);
    return {
      title: (hasRichMeta && trackOrTitle.title ? trackOrTitle.title : fallback.title) || "No track selected",
      artist: (trackOrTitle.artist || fallback.artist || "-") || "-",
      album: trackOrTitle.album || "",
      albumArtist: trackOrTitle.albumArtist || "",
      trackNumber: Number.isFinite(trackOrTitle.trackNumber) ? trackOrTitle.trackNumber : null,
      totalTracks: Number.isFinite(trackOrTitle.totalTracks) ? trackOrTitle.totalTracks : null,
      discNumber: Number.isFinite(trackOrTitle.discNumber) ? trackOrTitle.discNumber : null,
      totalDiscs: Number.isFinite(trackOrTitle.totalDiscs) ? trackOrTitle.totalDiscs : null,
      year: trackOrTitle.year || "",
      genre: trackOrTitle.genre || "",
      duration: Number.isFinite(trackOrTitle.duration) && trackOrTitle.duration > 0 ? trackOrTitle.duration : null,
      codec: trackOrTitle.codec || "",
      bitrate: trackOrTitle.bitrate || "",
      sampleRate: trackOrTitle.sampleRate || "",
      fileName: trackOrTitle.fileName || trackOrTitle.title || ""
    };
  }

  function syncShuffleQueue(playlist, currentTrack, existingQueue = [], randomFn = Math.random) {
    if (!Array.isArray(playlist) || playlist.length <= 1) {
      return [];
    }

    const playlistSet = new Set(playlist);
    const seen = new Set();
    const validQueue = [];

    if (Array.isArray(existingQueue)) {
      for (const track of existingQueue) {
        if (playlistSet.has(track) && track !== currentTrack && !seen.has(track)) {
          seen.add(track);
          validQueue.push(track);
        }
      }
    }

    if (validQueue.length > 0) {
      return validQueue;
    }

    const pool = playlist.filter((track) => track !== currentTrack);
    const deck = pool.length > 0 ? pool : [...playlist];
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(randomFn() * (i + 1));
      const tmp = deck[i];
      deck[i] = deck[j];
      deck[j] = tmp;
    }
    return deck;
  }

  const LYRICS_FONT_PRESETS = {
    default: '"Malgun Gothic", "맑은 고딕", "Segoe UI", Inter, Arial, sans-serif',
    serif: '"Noto Serif KR", "Batang", "바탕", "NanumMyeongjo", "나눔명조", Georgia, "Times New Roman", serif',
    rounded: '"NanumSquareRound", "나눔스퀘어라운드", "NanumSquareRoundOTF", "Gulim", "굴림", sans-serif',
    mono: '"D2Coding", "JetBrains Mono", Consolas, "DotumChe", "돋움체", "GulimChe", "굴림체", monospace',
  };

  const GENERIC_FONT_FAMILIES = new Set([
    "sans-serif",
    "serif",
    "monospace",
    "cursive",
    "fantasy",
    "system-ui",
    "ui-sans-serif",
    "ui-serif",
    "ui-monospace",
    "ui-rounded",
  ]);

  function resolveLyricsFontFamily(preset = "default", customFont = "") {
    if (preset === "custom") {
      const sanitized = String(customFont || "")
        .split(",")
        .map((part) => part.replace(/["';{}()<>\\]/g, "").trim())
        .filter(Boolean)
        .map((family) => (GENERIC_FONT_FAMILIES.has(family.toLowerCase()) ? family.toLowerCase() : `"${family}"`));

      if (sanitized.length > 0) {
        return `${sanitized.join(", ")}, ${LYRICS_FONT_PRESETS.default}`;
      }
    }
    return LYRICS_FONT_PRESETS[preset] || LYRICS_FONT_PRESETS.default;
  }

  const LYRICS_SOURCE = Object.freeze({
    LRC: "lrc",
    EXTERNAL_LRC: "external_lrc",
    EMBEDDED_LRC: "embedded_lrc",
    EMBEDDED_PLAIN: "embedded_plain",
    TXT_PLAIN: "txt_plain",
    USER_PLAIN: "user_plain",
    WHISPER: "whisper",
    FORCED_ALIGN: "forced_align",
    GEMINI: "gemini",
    GEMINI_ALIGN: "gemini_align",
    LRCLIB: "lrclib",
    LRCLIB_CACHED: "lrclib_cached",
    LOCAL: "local"
  });

  function isEmbeddedAudioSource(source) {
    return source === LYRICS_SOURCE.EMBEDDED_LRC || source === LYRICS_SOURCE.EMBEDDED_PLAIN;
  }

  function isPlainOnlyLyricsSource(source) {
    return (
      source === LYRICS_SOURCE.EMBEDDED_PLAIN ||
      source === LYRICS_SOURCE.TXT_PLAIN ||
      source === LYRICS_SOURCE.USER_PLAIN
    );
  }

  function isAiAnalyzedLyricsSource(source, hasLyrics = true) {
    if (!hasLyrics) {
      return false;
    }
    return (
      source !== LYRICS_SOURCE.LRC &&
      source !== LYRICS_SOURCE.EXTERNAL_LRC &&
      source !== LYRICS_SOURCE.EMBEDDED_LRC &&
      source !== LYRICS_SOURCE.EMBEDDED_PLAIN &&
      source !== LYRICS_SOURCE.TXT_PLAIN &&
      source !== LYRICS_SOURCE.USER_PLAIN
    );
  }

  function resolvePlainLyricsSourceLabel(source) {
    if (source === LYRICS_SOURCE.TXT_PLAIN) {
      return "로컬 텍스트(.txt) 가사";
    }
    if (source === LYRICS_SOURCE.USER_PLAIN) {
      return "직접 입력한 가사";
    }
    if (source === LYRICS_SOURCE.LRCLIB || source === LYRICS_SOURCE.LRCLIB_CACHED) {
      return "온라인 공식 가사";
    }
    if (source === LYRICS_SOURCE.EMBEDDED_PLAIN || source === "embedded") {
      return "내장 가사";
    }
    return "저장된 가사 텍스트";
  }

  function normalizePlainLyricsLines(rawOrLines) {
    const rawLines = Array.isArray(rawOrLines)
      ? rawOrLines
      : (typeof rawOrLines === "string" ? rawOrLines.split(/\r?\n/) : []);
    return rawLines
      .map((line) => String(line || "").trim())
      .filter(Boolean);
  }

  function buildPlainLyricsPlaceholderLines(lines) {
    return normalizePlainLyricsLines(lines).map((text, idx) => ({
      id: "plain_" + String(idx + 1).padStart(3, "0"),
      start: 0,
      end: 0,
      text
    }));
  }

  function evaluateForcedAlignmentQuality(lines) {
    if (!Array.isArray(lines) || lines.length === 0) {
      return {
        totalCount: 0,
        avgConfidence: 0,
        lowConfidenceCount: 0,
        lowConfidenceRatio: 0,
        zeroConfidenceCount: 0,
        zeroConfidenceRatio: 0,
        isLowConfidence: false,
        reason: null
      };
    }

    const totalCount = lines.length;
    let measuredCount = 0;
    let sumConfidence = 0;
    let lowConfidenceCount = 0;
    let zeroConfidenceCount = 0;

    for (const line of lines) {
      const hasNumericConf =
        line?.confidence !== undefined &&
        line?.confidence !== null &&
        Number.isFinite(Number(line.confidence));
      if (!hasNumericConf) {
        continue;
      }
      measuredCount += 1;
      const conf = Math.min(1, Math.max(0, Number(line.confidence)));
      sumConfidence += conf;
      if (conf === 0) {
        zeroConfidenceCount += 1;
      }
      if (conf < 0.25) {
        lowConfidenceCount += 1;
      }
    }

    if (measuredCount === 0) {
      return {
        totalCount,
        avgConfidence: 0,
        lowConfidenceCount: 0,
        lowConfidenceRatio: 0,
        zeroConfidenceCount: 0,
        zeroConfidenceRatio: 0,
        isLowConfidence: false,
        reason: null
      };
    }

    const avgConfidence = Number((sumConfidence / measuredCount).toFixed(3));
    const lowConfidenceRatio = Number((lowConfidenceCount / measuredCount).toFixed(3));
    const zeroConfidenceRatio = Number((zeroConfidenceCount / measuredCount).toFixed(3));

    let reason = null;
    if (zeroConfidenceRatio >= 0.2) {
      reason = "unaligned_tail";
    } else if (avgConfidence < 0.3) {
      reason = "low_average_confidence";
    } else if (lowConfidenceRatio >= 0.4) {
      reason = "many_low_confidence_lines";
    }

    return {
      totalCount,
      avgConfidence,
      lowConfidenceCount,
      lowConfidenceRatio,
      zeroConfidenceCount,
      zeroConfidenceRatio,
      isLowConfidence: Boolean(reason),
      reason
    };
  }

  function describeLyricsBadgeState({
    hasTrack = false,
    isTranscribing = false,
    isFileMissing = false,
    lyricsCount = 0,
    lyricsSource = null,
    plainLyricsCount = 0,
    plainLyricsSource = null,
    isLowConfidence = false
  } = {}) {
    if (!hasTrack) {
      return { text: "대기 중", variant: "" };
    }
    if (isFileMissing) {
      return { text: "파일 유실됨", variant: "error" };
    }
    if (isTranscribing) {
      return { text: "가사 처리 중…", variant: "analyzing" };
    }
    if (lyricsCount > 0) {
      if (lyricsSource === LYRICS_SOURCE.FORCED_ALIGN) {
        return isLowConfidence
          ? { text: `싱크 확인 필요 (${lyricsCount}줄)`, variant: "warning" }
          : { text: `싱크 완료 (${lyricsCount}줄)`, variant: "ready" };
      }
      if (lyricsSource === LYRICS_SOURCE.GEMINI_ALIGN) {
        return { text: `AI 보정 완료 (${lyricsCount}줄)`, variant: "ready" };
      }
      if (lyricsSource === LYRICS_SOURCE.WHISPER || lyricsSource === LYRICS_SOURCE.GEMINI) {
        return { text: `AI 전사 (${lyricsCount}줄)`, variant: "ready" };
      }
      if (lyricsSource === LYRICS_SOURCE.EMBEDDED_LRC) {
        return { text: `내장 싱크 가사 (${lyricsCount}줄)`, variant: "ready" };
      }
      if (lyricsSource === LYRICS_SOURCE.LRC || lyricsSource === LYRICS_SOURCE.EXTERNAL_LRC) {
        return { text: `외부 LRC 가사 (${lyricsCount}줄)`, variant: "ready" };
      }
      return { text: `싱크 완료 (${lyricsCount}줄)`, variant: "ready" };
    }
    if (plainLyricsCount > 0) {
      const originLabel = resolvePlainLyricsSourceLabel(plainLyricsSource);
      return { text: `${originLabel} (${plainLyricsCount}줄)`, variant: "" };
    }
    return { text: "가사 없음", variant: "" };
  }

  function describeAnalysisButtonsState({
    hasTrack = false,
    isTranscribing = false,
    sttEngine = "whisper",
    hasGeminiKey = false,
    lyricsCount = 0,
    lyricsSource = null,
    plainLyricsCount = 0,
    alignSuggested = false
  } = {}) {
    const hasLyrics = lyricsCount > 0;
    const hasPlainLyrics = plainLyricsCount > 0;
    const isLocal = sttEngine !== "gemini";
    const isAiAnalyzed = isAiAnalyzedLyricsSource(lyricsSource, hasLyrics);

    const analyze = isLocal && hasPlainLyrics
      ? {
          label: isAiAnalyzed ? "싱크 다시 맞추기" : "가사 싱크 맞추기",
          title: isAiAnalyzed
            ? "확보된 가사 텍스트로 로컬에서 싱크를 다시 맞춥니다"
            : "확보된 가사 텍스트에 맞춰 로컬에서 싱크를 생성합니다",
          reanalyze: isAiAnalyzed
        }
      : {
          label: isAiAnalyzed ? "가사 다시 생성" : "가사 자동 생성",
          title: isAiAnalyzed
            ? "현재 곡의 가사를 다시 생성합니다"
            : "공식 가사 확인 후 싱크 맞추기 또는 AI 전사를 실행합니다",
          reanalyze: isAiAnalyzed
        };

    const isGeminiAligned = hasLyrics && lyricsSource === LYRICS_SOURCE.GEMINI_ALIGN;
    const isForcedAligned = hasLyrics && lyricsSource === LYRICS_SOURCE.FORCED_ALIGN;
    const disabled = Boolean(isTranscribing || !hasTrack || !hasGeminiKey || !hasLyrics);
    const suggested = Boolean(
      !isTranscribing &&
      hasTrack &&
      hasGeminiKey &&
      hasLyrics &&
      !isGeminiAligned &&
      !isForcedAligned &&
      alignSuggested
    );

    let alignTitle;
    if (!hasGeminiKey) {
      alignTitle = "보조 기능: 설정에서 클라우드 AI API 키를 입력해주세요.";
    } else if (!hasLyrics) {
      alignTitle = "보정할 가사가 없습니다. 먼저 가사를 생성해주세요.";
    } else if (isGeminiAligned) {
      alignTitle = "공식 가사와 타임스탬프를 AI로 다시 보정합니다";
    } else {
      alignTitle = "보조 기능: 공식 가사와 타임스탬프를 AI로 보정합니다";
    }

    return {
      analyze,
      align: {
        label: isGeminiAligned ? "AI 가사 다시 보정" : "AI 가사 보정",
        title: alignTitle,
        disabled,
        realign: isGeminiAligned,
        suggested
      }
    };
  }

  function describeMainCtaState({
    hasTrack = false,
    isTranscribing = false,
    isFileMissing = false,
    sttEngine = "whisper",
    hasGeminiKey = false,
    lyricsCount = 0,
    lyricsSource = null,
    plainLyricsCount = 0,
    isLowConfidence = false,
    alignSuggested = false
  } = {}) {
    if (!hasTrack) {
      return {
        action: "none",
        label: "",
        title: "",
        tone: "ghost",
        disabled: true,
        showPrimaryBtn: false,
        showInlinePlainBtn: false,
        showMoreBtn: false,
        quietMoreBtn: true
      };
    }

    if (isTranscribing) {
      return {
        action: "cancel",
        label: "작업 취소",
        title: "진행 중인 가사 생성 작업을 취소합니다",
        tone: "danger",
        disabled: false,
        showPrimaryBtn: true,
        showInlinePlainBtn: false,
        showMoreBtn: false,
        quietMoreBtn: false
      };
    }

    if (isFileMissing) {
      return {
        action: "relocate",
        label: "파일 다시 찾기",
        title: "이동되거나 이름이 변경된 원본 음원 파일을 다시 연결합니다",
        tone: "danger",
        disabled: false,
        showPrimaryBtn: true,
        showInlinePlainBtn: false,
        showMoreBtn: true,
        quietMoreBtn: false
      };
    }

    if (lyricsCount === 0 && plainLyricsCount > 0) {
      if (sttEngine !== "gemini") {
        return {
          action: "analyze",
          label: "가사 싱크 맞추기",
          title: "확보된 가사 텍스트에 맞춰 로컬에서 싱크를 생성합니다",
          tone: "primary",
          disabled: false,
          showPrimaryBtn: true,
          showInlinePlainBtn: false,
          showMoreBtn: true,
          quietMoreBtn: false
        };
      }
      return {
        action: "analyze",
        label: "AI 전사",
        title: "클라우드 AI로 노래를 전사해 가사를 생성합니다",
        tone: "primary",
        disabled: false,
        showPrimaryBtn: true,
        showInlinePlainBtn: false,
        showMoreBtn: true,
        quietMoreBtn: false
      };
    }

    if (lyricsCount === 0 && plainLyricsCount === 0) {
      return {
        action: "analyze",
        label: "가사 자동 생성",
        title: "공식 가사를 찾아 싱크를 맞추거나 AI 전사로 가사를 생성합니다",
        tone: "primary",
        disabled: false,
        showPrimaryBtn: true,
        showInlinePlainBtn: true,
        showMoreBtn: true,
        quietMoreBtn: false
      };
    }

    if (lyricsCount > 0 && lyricsSource === LYRICS_SOURCE.FORCED_ALIGN && isLowConfidence) {
      return {
        action: "plain_modal",
        label: "가사 텍스트 수정",
        title: "싱크 정확도가 낮습니다. 가사 텍스트를 확인·수정하고 다시 맞춥니다",
        tone: "warning",
        disabled: false,
        showPrimaryBtn: true,
        showInlinePlainBtn: false,
        showMoreBtn: true,
        quietMoreBtn: false
      };
    }

    if (
      lyricsCount > 0 &&
      lyricsSource === LYRICS_SOURCE.WHISPER &&
      plainLyricsCount > 0 &&
      hasGeminiKey &&
      alignSuggested
    ) {
      return {
        action: "align",
        label: "AI 가사 보정",
        title: "AI 전사 결과를 확보된 가사 텍스트에 맞춰 보정합니다",
        tone: "primary",
        disabled: false,
        showPrimaryBtn: true,
        showInlinePlainBtn: false,
        showMoreBtn: true,
        quietMoreBtn: false
      };
    }

    if (lyricsCount > 0 && lyricsSource === LYRICS_SOURCE.WHISPER && plainLyricsCount === 0) {
      return {
        action: "plain_modal",
        label: "가사 입력해 싱크 맞추기",
        title: "가사 텍스트를 입력해 싱크 정확도를 높입니다",
        tone: "subtle",
        disabled: false,
        showPrimaryBtn: true,
        showInlinePlainBtn: false,
        showMoreBtn: true,
        quietMoreBtn: false
      };
    }

    return {
      action: "none",
      label: "",
      title: "",
      tone: "ghost",
      disabled: false,
      showPrimaryBtn: false,
      showInlinePlainBtn: false,
      showMoreBtn: true,
      quietMoreBtn: true
    };
  }

  function describeLibraryLyricsStatus({
    lyricsCount = 0,
    lyricsSource = null,
    plainLyricsCount = 0,
    isLowConfidence = false,
    syncReviewed = false
  } = {}) {
    if (lyricsCount > 0 && !isPlainOnlyLyricsSource(lyricsSource)) {
      if (lyricsSource === LYRICS_SOURCE.FORCED_ALIGN && isLowConfidence && !syncReviewed) {
        return { kind: "warning", label: "!", tooltip: "싱크 확인 필요" };
      }
      return { kind: "synced", label: "Y", tooltip: "싱크 완료" };
    }
    if (plainLyricsCount > 0 || (lyricsCount > 0 && isPlainOnlyLyricsSource(lyricsSource))) {
      return { kind: "none", label: "N", tooltip: "텍스트 가사 (싱크 미완료)" };
    }
    return { kind: "none", label: "N", tooltip: "가사 없음" };
  }

  const api = {
    clampTime,
    formatClock,
    formatLrcTimestamp,
    formatVttTimestamp,
    getActiveLineIndex,
    serializeLrc,
    serializeVtt,
    escapeHtml,
    parseTimeString,
    adjustTimestamp,
    resolveTrackMeta,
    syncShuffleQueue,
    LYRICS_FONT_PRESETS,
    resolveLyricsFontFamily,
    LYRICS_SOURCE,
    isEmbeddedAudioSource,
    isPlainOnlyLyricsSource,
    isAiAnalyzedLyricsSource,
    resolvePlainLyricsSourceLabel,
    normalizePlainLyricsLines,
    buildPlainLyricsPlaceholderLines,
    evaluateForcedAlignmentQuality,
    describeLyricsBadgeState,
    describeAnalysisButtonsState,
    describeMainCtaState,
    describeLibraryLyricsStatus
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }

  if (root) {
    root.lyricsCore = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
