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
    if (str === null || str === undefined) return "";
    return String(str)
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

  function normalizeHexColor(value, fallback) {
    const raw = typeof value === "string" ? value.trim() : "";
    if (/^#[0-9a-fA-F]{6}$/.test(raw)) {
      return raw.toLowerCase();
    }
    const shortMatch = raw.match(/^#([0-9a-fA-F]{3})$/);
    if (shortMatch) {
      const [r, g, b] = shortMatch[1].split("");
      return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
    }
    return fallback;
  }

  function getRelativeLuminance(hexColor) {
    const hex = normalizeHexColor(hexColor, "#000000").slice(1);
    const channels = [0, 2, 4].map((offset) => {
      const srgb = parseInt(hex.slice(offset, offset + 2), 16) / 255;
      return srgb <= 0.03928 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  }

  const FLOATING_CONTROLS_POSITIONS = new Set([
    "bottom-left",
    "bottom-center",
    "bottom-right",
    "top-left",
    "top-center",
    "top-right",
  ]);

  function computeFloatingVisualTokens(settings = {}) {
    const src = settings && typeof settings === "object" ? settings : {};
    const bgColor = normalizeHexColor(src.bgColor ?? src.floatingBgColor, "#0b0d11");
    const fontColor = normalizeHexColor(src.fontColor ?? src.floatingFontColor, "#ffffff");

    const rawOpacity = src.opacity !== undefined ? src.opacity : src.floatingOpacity;
    const opacity = (
      rawOpacity !== undefined &&
      rawOpacity !== null &&
      rawOpacity !== "" &&
      Number.isFinite(Number(rawOpacity))
    )
      ? Math.min(1, Math.max(0, Number(rawOpacity)))
      : 0.85;

    const rawAlign = src.align ?? src.floatingAlign;
    const align = ["left", "center", "right"].includes(rawAlign) ? rawAlign : "center";

    const rawControlsPos = src.controlsPosition ?? src.floatingControlsPosition;
    const controlsPosition = FLOATING_CONTROLS_POSITIONS.has(rawControlsPos) ? rawControlsPos : "bottom-left";

    const rawFontSize = src.fontSize !== undefined ? src.fontSize : src.floatingFontSize;
    const fontSize = (
      rawFontSize !== undefined &&
      rawFontSize !== null &&
      rawFontSize !== "" &&
      Number.isFinite(Number(rawFontSize)) &&
      Number(rawFontSize) > 0
    )
      ? Math.min(48, Math.max(10, Math.round(Number(rawFontSize))))
      : 18;

    const fontPreset = src.fontPreset || src.floatingFontPreset || "default";
    const fontCustom = src.fontCustom ?? src.floatingFontCustom ?? "";
    const fontFamily = resolveLyricsFontFamily(fontPreset, fontCustom);

    const borderOpacity = Number((opacity * 0.18).toFixed(3));
    const controlsBgOpacity = opacity;
    const controlsHoverBgOpacity = Number(Math.max(opacity, 0.72).toFixed(3));
    const controlsHoverBorderOpacity = Number(Math.max(borderOpacity, 0.18).toFixed(3));
    const backdropBlur = opacity > 0 ? "12px" : "0px";

    const fontLum = getRelativeLuminance(fontColor);
    const bgLum = getRelativeLuminance(bgColor);
    let textShadow;
    if (opacity < 0.25) {
      textShadow = fontLum > 0.45
        ? "0 2px 10px rgba(0, 0, 0, 0.72)"
        : "0 1px 6px rgba(255, 255, 255, 0.72)";
    } else {
      textShadow = bgLum > 0.55
        ? "0 1px 4px rgba(0, 0, 0, 0.18)"
        : "0 2px 10px rgba(0, 0, 0, 0.6)";
    }

    return {
      bgColor,
      fontColor,
      opacity,
      align,
      controlsPosition,
      fontSize,
      fontFamily,
      borderOpacity,
      controlsBgOpacity,
      controlsHoverBgOpacity,
      controlsHoverBorderOpacity,
      backdropBlur,
      textShadow
    };
  }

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

  const LOW_CONFIDENCE_LINE_THRESHOLD = 0.25;
  const LOW_AVG_CONFIDENCE_THRESHOLD = 0.3;

  function hasNumericConfidence(line) {
    return (
      line?.confidence !== undefined &&
      line?.confidence !== null &&
      line?.confidence !== "" &&
      Number.isFinite(Number(line.confidence))
    );
  }

  function clampConfidenceValue(value) {
    return Math.min(1, Math.max(0, Number(value)));
  }

  function isResolvableConfidenceValue(line) {
    return hasNumericConfidence(line) && clampConfidenceValue(line.confidence) < LOW_AVG_CONFIDENCE_THRESHOLD;
  }

  function findLongestConfidenceRange(lines, predicate, totalCount) {
    if (!Array.isArray(lines) || lines.length === 0) return null;

    let totalMatched = 0;
    let bestStart = -1;
    let bestEnd = -1;
    let bestLen = 0;
    let curStart = -1;

    for (let i = 0; i < lines.length; i++) {
      if (predicate(lines[i])) {
        totalMatched += 1;
        if (curStart === -1) curStart = i;
      } else if (curStart !== -1) {
        const curEnd = i - 1;
        const curLen = curEnd - curStart + 1;
        if (curLen > bestLen || (curLen === bestLen && curStart > bestStart)) {
          bestStart = curStart;
          bestEnd = curEnd;
          bestLen = curLen;
        }
        curStart = -1;
      }
    }

    if (curStart !== -1) {
      const curEnd = lines.length - 1;
      const curLen = curEnd - curStart + 1;
      if (curLen > bestLen || (curLen === bestLen && curStart > bestStart)) {
        bestStart = curStart;
        bestEnd = curEnd;
        bestLen = curLen;
      }
    }

    if (bestStart === -1) return null;

    let startTime = null;
    for (let i = bestStart; i <= bestEnd; i++) {
      if (Number.isFinite(Number(lines[i]?.start))) {
        startTime = Number(lines[i].start);
        break;
      }
    }

    let endTime = null;
    for (let i = bestEnd; i >= bestStart; i--) {
      if (Number.isFinite(Number(lines[i]?.end))) {
        endTime = Number(lines[i].end);
        break;
      }
      if (Number.isFinite(Number(lines[i]?.start))) {
        endTime = Number(lines[i].start);
        break;
      }
    }

    const tailCutoff = totalCount - Math.max(1, Math.ceil(totalCount * 0.15));
    const isTail = bestEnd >= tailCutoff || bestStart >= totalCount * 0.5;

    return {
      startLine: bestStart + 1,
      endLine: bestEnd + 1,
      startTime,
      endTime,
      count: totalMatched,
      blockCount: bestLen,
      isTail
    };
  }

  function formatRangeDetail(range) {
    if (!range) return "";
    const lineRange = range.startLine === range.endLine
      ? `${range.startLine}번 줄`
      : `${range.startLine}~${range.endLine}번 줄`;
    if (Number.isFinite(range.startTime)) {
      const timeRange = Number.isFinite(range.endTime) && range.endTime - range.startTime >= 3
        ? `${formatClock(range.startTime)}~${formatClock(range.endTime)}`
        : `${formatClock(range.startTime)} 부근`;
      return `${lineRange} · ${timeRange}`;
    }
    return lineRange;
  }

  function formatLowConfidenceNotice(quality) {
    if (!quality || !quality.isLowConfidence) {
      return "";
    }
    if (quality.severity === "minor") {
      const count = Number(quality.unresolvedIssueCount) || quality.unalignedRange?.count || 0;
      if (quality.unalignedRange) {
        const range = quality.unalignedRange;
        const lineRange = range.startLine === range.endLine
          ? `${range.startLine}번 줄`
          : `${range.startLine}~${range.endLine}번 줄`;
        return `${count}줄 싱크 확인 필요 (${lineRange})`;
      }
      return `${count > 0 ? `${count}줄 ` : ""}싱크 확인 필요`;
    }
    if (quality.reason === "unaligned_tail") {
      if (quality.unalignedRange) {
        const rangeText = formatRangeDetail(quality.unalignedRange);
        const total = Number(quality.totalCount) || 0;
        const posLabel = quality.unalignedRange.isTail
          ? "후반부"
          : (total > 0 && quality.unalignedRange.startLine <= Math.ceil(total * 0.25) ? "초반부" : "중간 구간");
        return `${posLabel} 싱크가 어긋납니다 (${rangeText}). 가사 텍스트를 확인하거나 AI 전사를 시도해 보세요.`;
      }
      return "후반부 싱크가 어긋납니다. 가사 확인 또는 AI 전사를 시도해 보세요.";
    }
    if (quality.lowConfidenceRange) {
      const rangeText = formatRangeDetail(quality.lowConfidenceRange);
      return `싱크 정확도가 낮습니다 (주요 확인 구간: ${rangeText}). 가사 편집으로 조정하거나 보컬 분리·AI 전사를 시도해 보세요.`;
    }
    return "싱크 정확도가 낮습니다. 가사 편집으로 조정하거나 보컬 분리·AI 전사를 시도해 보세요.";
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
        reason: null,
        unalignedRange: null,
        lowConfidenceRange: null
      };
    }

    const totalCount = lines.length;
    let measuredCount = 0;
    let sumConfidence = 0;
    let lowConfidenceCount = 0;
    let zeroConfidenceCount = 0;

    for (const line of lines) {
      if (!hasNumericConfidence(line)) {
        continue;
      }
      measuredCount += 1;
      const conf = clampConfidenceValue(line.confidence);
      sumConfidence += conf;
      if (conf === 0) {
        zeroConfidenceCount += 1;
      }
      if (conf < LOW_CONFIDENCE_LINE_THRESHOLD) {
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
        reason: null,
        unalignedRange: null,
        lowConfidenceRange: null
      };
    }

    const avgConfidence = Number((sumConfidence / measuredCount).toFixed(3));
    const lowConfidenceRatio = Number((lowConfidenceCount / measuredCount).toFixed(3));
    const zeroConfidenceRatio = Number((zeroConfidenceCount / measuredCount).toFixed(3));

    let reason = null;
    if (zeroConfidenceRatio >= 0.2) {
      reason = "unaligned_tail";
    } else if (avgConfidence < LOW_AVG_CONFIDENCE_THRESHOLD) {
      reason = "low_average_confidence";
    } else if (lowConfidenceRatio >= 0.4) {
      reason = "many_low_confidence_lines";
    }

    const unalignedRange = findLongestConfidenceRange(
      lines,
      (line) => hasNumericConfidence(line) && clampConfidenceValue(line.confidence) === 0,
      totalCount
    );
    const lowConfidenceRange = findLongestConfidenceRange(
      lines,
      (line) => hasNumericConfidence(line) && clampConfidenceValue(line.confidence) < LOW_CONFIDENCE_LINE_THRESHOLD,
      totalCount
    );

    return {
      totalCount,
      avgConfidence,
      lowConfidenceCount,
      lowConfidenceRatio,
      zeroConfidenceCount,
      zeroConfidenceRatio,
      isLowConfidence: Boolean(reason),
      reason,
      unalignedRange,
      lowConfidenceRange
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
    isLowConfidence = false,
    issueSeverity = null,
    unresolvedIssueCount = 0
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
        if (issueSeverity === "minor") {
          return {
            text: unresolvedIssueCount > 0
              ? `일부 확인 필요 (${unresolvedIssueCount}줄)`
              : `일부 확인 필요 (${lyricsCount}줄)`,
            variant: "minor"
          };
        }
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
        show: Boolean(hasGeminiKey),
        label: isGeminiAligned ? "AI 가사 다시 보정" : "AI 가사 보정",
        title: alignTitle,
        disabled,
        realign: isGeminiAligned,
        suggested
      }
    };
  }

  function describeMoreMenuState({
    hasTrack = false,
    isTranscribing = false,
    sttEngine = "whisper",
    hasGeminiKey = false,
    lyricsCount = 0,
    lyricsSource = null,
    plainLyricsCount = 0,
    alignSuggested = false
  } = {}) {
    const { analyze, align } = describeAnalysisButtonsState({
      hasTrack,
      isTranscribing,
      sttEngine,
      hasGeminiKey,
      lyricsCount,
      lyricsSource,
      plainLyricsCount,
      alignSuggested
    });
    const busyOrEmpty = !hasTrack || Boolean(isTranscribing);

    return {
      plainLyrics: {
        disabled: busyOrEmpty
      },
      reanalyze: {
        label: analyze.label,
        title: analyze.title,
        disabled: busyOrEmpty
      },
      fallbackStt: {
        show: sttEngine !== "gemini",
        label: "AI 전사",
        title: "공식 가사 싱크 맞추기를 건너뛰고 로컬 AI 전사만 실행합니다",
        disabled: busyOrEmpty
      },
      fallbackSttAlign: {
        show: Boolean(hasGeminiKey),
        label: "AI 전사 후 보정",
        title: "AI 전사를 실행한 뒤 공식 가사 텍스트에 맞춰 AI 가사 보정까지 이어서 수행합니다",
        disabled: busyOrEmpty
      },
      align: {
        show: align.show,
        label: align.label,
        title: align.title,
        disabled: align.disabled,
        realign: align.realign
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

  function extractPlainLyricsForForcedAlign(cached) {
    if (!cached || typeof cached !== "object") {
      return { lines: [], source: null };
    }

    const embeddedPlain = normalizePlainLyricsLines(cached.embeddedPlainLyrics);
    if (embeddedPlain.length > 0) {
      return {
        lines: embeddedPlain,
        source:
          cached.plainLyricsSource ||
          (cached.hasEmbeddedLyrics ? LYRICS_SOURCE.EMBEDDED_PLAIN : LYRICS_SOURCE.LRCLIB_CACHED)
      };
    }

    if (Array.isArray(cached.lyrics) && cached.lyrics.length > 0) {
      const src = cached.metadata?.source || cached.source || null;
      if (src !== LYRICS_SOURCE.WHISPER && src !== LYRICS_SOURCE.GEMINI && src !== "local") {
        const lines = normalizePlainLyricsLines(
          cached.lyrics.map((line) => (typeof line === "string" ? line : line?.text))
        );
        if (lines.length > 0) {
          return {
            lines,
            source: isPlainOnlyLyricsSource(src)
              ? src
              : (cached.hasEmbeddedLyrics ? LYRICS_SOURCE.EMBEDDED_PLAIN : src)
          };
        }
      }
    }

    return { lines: [], source: null };
  }

  function summarizeForcedAlignmentIssues(lyrics, lyricsSource = LYRICS_SOURCE.FORCED_ALIGN, syncReviewed = false) {
    if (
      lyricsSource !== LYRICS_SOURCE.FORCED_ALIGN ||
      syncReviewed ||
      !Array.isArray(lyrics) ||
      lyrics.length === 0
    ) {
      return {
        hasIssues: false,
        totalIssueCount: 0,
        unresolvedCount: 0,
        resolvedCount: 0,
        unresolvedIds: [],
        resolvedIds: [],
        issueById: {},
        quality: null,
        severity: "none",
        allResolved: true
      };
    }

    const rawQuality = evaluateForcedAlignmentQuality(lyrics);
    const lowLineThreshold = rawQuality.reason === "low_average_confidence"
      ? LOW_AVG_CONFIDENCE_THRESHOLD
      : LOW_CONFIDENCE_LINE_THRESHOLD;
    const issueById = {};
    const unresolvedIds = [];
    const resolvedIds = [];

    for (const line of lyrics) {
      if (!hasNumericConfidence(line)) continue;
      const conf = clampConfidenceValue(line.confidence);
      let kind = null;
      if (conf === 0) {
        kind = "unaligned";
      } else if (rawQuality.isLowConfidence && conf < lowLineThreshold) {
        kind = "low_confidence";
      }
      if (!kind) continue;

      const resolved = line.syncResolved === true;
      const id = line.id;
      if (id) {
        issueById[id] = { kind, resolved };
      }
      if (resolved) {
        resolvedIds.push(id);
      } else {
        unresolvedIds.push(id);
      }
    }

    const totalIssueCount = unresolvedIds.length + resolvedIds.length;
    const hasIssues = unresolvedIds.length > 0;
    const severity = hasIssues ? (rawQuality.isLowConfidence ? "major" : "minor") : "none";

    let quality = null;
    if (hasIssues) {
      const hasUnresolvedUnaligned = unresolvedIds.some((id) => issueById[id]?.kind === "unaligned");
      quality = {
        ...rawQuality,
        isLowConfidence: true,
        severity,
        reason: rawQuality.reason || (hasUnresolvedUnaligned ? "unaligned_tail" : "low_average_confidence"),
        unalignedRange: findLongestConfidenceRange(
          lyrics,
          (line) => !line?.syncResolved && hasNumericConfidence(line) && clampConfidenceValue(line.confidence) === 0,
          lyrics.length
        ),
        lowConfidenceRange: findLongestConfidenceRange(
          lyrics,
          (line) => !line?.syncResolved && hasNumericConfidence(line) && clampConfidenceValue(line.confidence) < lowLineThreshold,
          lyrics.length
        ),
        unresolvedIssueCount: unresolvedIds.length
      };
    }

    return {
      hasIssues,
      severity,
      totalIssueCount,
      unresolvedCount: unresolvedIds.length,
      resolvedCount: resolvedIds.length,
      unresolvedIds,
      resolvedIds,
      issueById,
      quality,
      allResolved: !hasIssues
    };
  }

  function resolveLyricLineIssues(lyrics, targetIds) {
    const list = Array.isArray(lyrics) ? lyrics.map((line) => ({ ...line })) : [];
    const idSet = toIdSet(targetIds);
    if (list.length === 0 || idSet.size === 0) {
      return { lyrics: list, resolvedCount: 0 };
    }

    let resolvedCount = 0;
    const nextLyrics = list.map((line) => {
      if (
        idSet.has(line.id) &&
        isResolvableConfidenceValue(line) &&
        line.syncResolved !== true
      ) {
        resolvedCount += 1;
        return { ...line, syncResolved: true };
      }
      return line;
    });

    return { lyrics: nextLyrics, resolvedCount };
  }

  function describeLibraryLyricsStatus({
    lyricsCount = 0,
    lyricsSource = null,
    plainLyricsCount = 0,
    isLowConfidence = false,
    syncReviewed = false,
    unresolvedIssueCount = 0,
    issueSeverity = null
  } = {}) {
    if (lyricsCount > 0 && !isPlainOnlyLyricsSource(lyricsSource)) {
      if (lyricsSource === LYRICS_SOURCE.FORCED_ALIGN && !syncReviewed && (isLowConfidence || unresolvedIssueCount > 0)) {
        if (issueSeverity === "minor") {
          const tooltip = unresolvedIssueCount > 0
            ? `일부 줄 확인 필요 (미해결 ${unresolvedIssueCount}줄)`
            : "일부 줄 확인 필요";
          return { kind: "minor", label: "?", tooltip };
        }
        const tooltip = unresolvedIssueCount > 0
          ? `싱크 확인 필요 (미해결 ${unresolvedIssueCount}줄)`
          : "싱크 확인 필요";
        return { kind: "warning", label: "!", tooltip };
      }
      return { kind: "synced", label: "Y", tooltip: "싱크 완료" };
    }
    if (plainLyricsCount > 0 || (lyricsCount > 0 && isPlainOnlyLyricsSource(lyricsSource))) {
      return { kind: "none", label: "N", tooltip: "텍스트 가사 (싱크 미완료)" };
    }
    return { kind: "none", label: "N", tooltip: "가사 없음" };
  }

  const DEFAULT_SHORTCUTS = Object.freeze({
    // 재생 제어
    togglePlay: "Space",
    seekBackward: "ArrowLeft",
    seekForward: "ArrowRight",
    volumeUp: "ArrowUp",
    volumeDown: "ArrowDown",
    prevTrack: "KeyP",
    nextTrack: "KeyN",
    toggleMute: "KeyM",
    toggleFloating: "KeyF",
    // 가사 편집 전용 (WASD + QER, 재생 제어와 중복 0건)
    editPrevLine: "KeyW",
    editNextLine: "KeyS",
    editSyncDec1: "KeyA",
    editSyncInc1: "KeyD",
    editSyncDec5: "KeyQ",
    editSyncInc5: "KeyE",
    editSyncCurrent: "KeyR"
  });

  const SHORTCUT_DISPLAY_MAP = Object.freeze({
    Space: "Space",
    Enter: "Enter",
    Tab: "Tab",
    ArrowUp: "↑",
    ArrowDown: "↓",
    ArrowLeft: "←",
    ArrowRight: "→",
    BracketLeft: "[",
    BracketRight: "]",
    Comma: ",",
    Period: ".",
    Slash: "/",
    Backslash: "\\",
    Minus: "-",
    Equal: "=",
    Semicolon: ";",
    Quote: "'",
    Backquote: "`",
    NumpadAdd: "Num +",
    NumpadSubtract: "Num -",
    NumpadMultiply: "Num *",
    NumpadDivide: "Num /",
    NumpadDecimal: "Num .",
    NumpadEnter: "Num Enter"
  });

  function formatShortcutLabel(code) {
    const raw = typeof code === "string" ? code.trim() : "";
    if (!raw || raw === "None") return "None";
    if (SHORTCUT_DISPLAY_MAP[raw]) return SHORTCUT_DISPLAY_MAP[raw];
    const keyMatch = raw.match(/^Key([A-Z])$/);
    if (keyMatch) return keyMatch[1];
    const digitMatch = raw.match(/^Digit([0-9])$/);
    if (digitMatch) return digitMatch[1];
    const numpadMatch = raw.match(/^Numpad([0-9])$/);
    if (numpadMatch) return `Num ${numpadMatch[1]}`;
    return raw;
  }

  function applyShortcutAssignment(shortcuts, targetAction, keyCode) {
    const next = { ...(shortcuts || {}) };
    if (!targetAction) {
      return { shortcuts: next, clearedAction: null, assignedKey: "" };
    }
    const normalizedKey = typeof keyCode === "string" ? keyCode.trim() : "";
    if (!normalizedKey || normalizedKey === "None") {
      next[targetAction] = "";
      return { shortcuts: next, clearedAction: null, assignedKey: "" };
    }

    let clearedAction = null;
    for (const [action, code] of Object.entries(next)) {
      if (action !== targetAction && code === normalizedKey) {
        next[action] = "";
        if (!clearedAction) {
          clearedAction = action;
        }
      }
    }
    next[targetAction] = normalizedKey;
    return { shortcuts: next, clearedAction, assignedKey: normalizedKey };
  }

  function generateUniqueEditLineId(lyrics, prefix = "edit") {
    const existing = new Set(
      (Array.isArray(lyrics) ? lyrics : [])
        .map((line) => (line && typeof line.id === "string" ? line.id : null))
        .filter(Boolean)
    );
    let n = 1;
    while (existing.has(`${prefix}_${String(n).padStart(3, "0")}`)) {
      n += 1;
    }
    return `${prefix}_${String(n).padStart(3, "0")}`;
  }

  function toIdSet(selectedIds) {
    if (selectedIds instanceof Set) return selectedIds;
    if (Array.isArray(selectedIds)) return new Set(selectedIds);
    return new Set();
  }

  function shiftSelectedLyricLines(lyrics, selectedIds, delta) {
    const list = Array.isArray(lyrics) ? lyrics.map((line) => ({ ...line })) : [];
    const idSet = toIdSet(selectedIds);
    if (list.length === 0 || idSet.size === 0 || !Number.isFinite(Number(delta))) {
      return { lyrics: list, movedCount: 0 };
    }

    const numericDelta = Number(delta);
    let movedCount = 0;
    const nextLyrics = list.map((line) => {
      if (!idSet.has(line.id)) {
        return line;
      }
      const nextStart = adjustTimestamp(Number(line.start), numericDelta);
      const nextEnd = Number.isFinite(line.end)
        ? Math.max(nextStart, adjustTimestamp(Number(line.end), numericDelta))
        : line.end;
      const timeChanged =
        nextStart !== Number(line.start) ||
        (Number.isFinite(line.end) && nextEnd !== Number(line.end));
      const shouldResolve =
        timeChanged &&
        isResolvableConfidenceValue(line);
      movedCount += 1;
      return {
        ...line,
        start: nextStart,
        end: nextEnd,
        ...(shouldResolve ? { syncResolved: true } : {})
      };
    });

    return { lyrics: nextLyrics, movedCount };
  }

  function insertLyricLine(lyrics, afterLineId = null, options = {}) {
    const list = Array.isArray(lyrics) ? lyrics.map((line) => ({ ...line })) : [];
    const {
      currentTime = 0,
      syncOffset = 0,
      text = "",
      idPrefix = "edit"
    } = options || {};

    const afterIdx = afterLineId ? list.findIndex((line) => line.id === afterLineId) : -1;
    const insertedIndex = afterIdx >= 0 ? afterIdx + 1 : list.length;

    let start = 0;
    if (list.length === 0) {
      start = adjustTimestamp(Number(currentTime || 0) - Number(syncOffset || 0), 0);
    } else {
      const prev = insertedIndex > 0 ? list[insertedIndex - 1] : null;
      const next = insertedIndex < list.length ? list[insertedIndex] : null;
      if (prev && next) {
        if (Number(next.start) > Number(prev.start)) {
          start = adjustTimestamp((Number(prev.start) + Number(next.start)) / 2, 0);
        } else {
          start = adjustTimestamp(Math.min(Number(prev.start), Number(next.start)), 0);
        }
      } else if (prev) {
        start = adjustTimestamp(Number(prev.start) + 1.0, 0);
      } else {
        start = 0;
      }
    }

    const insertedLine = {
      id: generateUniqueEditLineId(list, idPrefix),
      start,
      end: start,
      text: String(text || "")
    };
    list.splice(insertedIndex, 0, insertedLine);
    return { lyrics: list, insertedLine, insertedIndex };
  }

  function splitLyricLine(lyrics, lineId, splitOffset = null, options = {}) {
    const list = Array.isArray(lyrics) ? lyrics.map((line) => ({ ...line })) : [];
    const idx = list.findIndex((line) => line.id === lineId);
    if (idx === -1) {
      return { ok: false, reason: "not_found", lyrics: list };
    }

    const rawText = String(list[idx].text || "");
    if (Array.from(rawText.trim()).length < 2) {
      return { ok: false, reason: "cannot_split", lyrics: list };
    }

    const isLowSurrogateAt = (str, i) => {
      if (i <= 0 || i >= str.length) return false;
      const prevCode = str.charCodeAt(i - 1);
      const currCode = str.charCodeAt(i);
      return prevCode >= 0xD800 && prevCode <= 0xDBFF && currCode >= 0xDC00 && currCode <= 0xDFFF;
    };

    let pos = -1;
    if (
      Number.isInteger(splitOffset) &&
      splitOffset > 0 &&
      splitOffset < rawText.length &&
      !isLowSurrogateAt(rawText, splitOffset) &&
      rawText.slice(0, splitOffset).trim() &&
      rawText.slice(splitOffset).trim()
    ) {
      pos = splitOffset;
    } else {
      const mid = Math.floor(rawText.length / 2);
      let bestWs = -1;
      let bestDist = Infinity;
      for (let i = 1; i < rawText.length; i += 1) {
        if (/\s/.test(rawText[i])) {
          if (rawText.slice(0, i).trim() && rawText.slice(i).trim()) {
            const dist = Math.abs(i - mid);
            if (dist < bestDist) {
              bestDist = dist;
              bestWs = i;
            }
          }
        }
      }
      if (bestWs !== -1) {
        pos = bestWs;
      } else {
        const codePoints = Array.from(rawText);
        const midCp = Math.floor(codePoints.length / 2);
        pos = codePoints.slice(0, midCp).join("").length;
      }
    }

    const leftText = rawText.slice(0, pos).trim();
    const rightText = rawText.slice(pos).trim();
    if (!leftText || !rightText) {
      return { ok: false, reason: "cannot_split", lyrics: list };
    }

    const targetStart = Number.isFinite(list[idx].start) ? list[idx].start : 0;
    const nextLine = list[idx + 1];
    let secondStart;
    if (nextLine && Number.isFinite(nextLine.start)) {
      if (nextLine.start > targetStart) {
        const ratio = leftText.length / (leftText.length + rightText.length);
        secondStart = adjustTimestamp(targetStart + (nextLine.start - targetStart) * ratio, 0);
        if (secondStart === targetStart) {
          secondStart = Math.min(adjustTimestamp(nextLine.start, 0), adjustTimestamp(targetStart + 0.05, 0));
        }
      } else {
        secondStart = adjustTimestamp(targetStart, 0);
      }
    } else {
      secondStart = adjustTimestamp(targetStart + 1.5, 0);
    }

    const firstLine = {
      ...list[idx],
      text: leftText,
      end: secondStart
    };
    const secondLine = {
      id: generateUniqueEditLineId(list, options?.idPrefix || "edit"),
      start: secondStart,
      end: Number.isFinite(list[idx].end) && list[idx].end > secondStart ? list[idx].end : secondStart,
      text: rightText
    };

    list.splice(idx, 1, firstLine, secondLine);
    return { ok: true, lyrics: list, firstLine, secondLine, index: idx };
  }

  function mergeLyricLines(lyrics, selectedIds) {
    const list = Array.isArray(lyrics) ? lyrics.map((line) => ({ ...line })) : [];
    const idSet = toIdSet(selectedIds);
    const indices = [];
    for (let i = 0; i < list.length; i += 1) {
      if (idSet.has(list[i].id)) {
        indices.push(i);
      }
    }

    if (indices.length === 0) {
      return { ok: false, reason: "nothing_selected", lyrics: list };
    }
    if (indices.length === 1) {
      if (indices[0] + 1 < list.length) {
        indices.push(indices[0] + 1);
      } else {
        return { ok: false, reason: "need_next_or_multiple", lyrics: list };
      }
    }

    const firstIdx = indices[0];
    const lastIdx = indices[indices.length - 1];
    const mergedText = indices
      .map((i) => String(list[i].text || "").trim())
      .filter(Boolean)
      .join(" ");
    const mergedLine = {
      ...list[firstIdx],
      text: mergedText,
      end: Number.isFinite(list[lastIdx].end) ? list[lastIdx].end : list[firstIdx].end
    };

    const indexSet = new Set(indices);
    const nextLyrics = [];
    for (let i = 0; i < list.length; i += 1) {
      if (i === firstIdx) {
        nextLyrics.push(mergedLine);
      } else if (!indexSet.has(i)) {
        nextLyrics.push(list[i]);
      }
    }

    return { ok: true, lyrics: nextLyrics, mergedLine, mergedCount: indices.length };
  }

  function deleteLyricLines(lyrics, selectedIds) {
    const list = Array.isArray(lyrics) ? lyrics.map((line) => ({ ...line })) : [];
    const idSet = toIdSet(selectedIds);
    const firstRemovedIdx = list.findIndex((line) => idSet.has(line.id));
    if (firstRemovedIdx === -1) {
      return { lyrics: list, deletedCount: 0, nextSelectedId: null };
    }

    const nextLyrics = list.filter((line) => !idSet.has(line.id));
    const nextSelectedId = nextLyrics.length === 0
      ? null
      : nextLyrics[Math.min(firstRemovedIdx, nextLyrics.length - 1)].id;

    return {
      lyrics: nextLyrics,
      deletedCount: list.length - nextLyrics.length,
      nextSelectedId
    };
  }

  function computeNextSelectionRange(lyrics, currentIds, anchorId, targetId, { ctrlKey = false, shiftKey = false } = {}) {
    const list = Array.isArray(lyrics) ? lyrics : [];
    const currentSet = toIdSet(currentIds);
    const validCurrent = list.filter((line) => currentSet.has(line.id)).map((line) => line.id);
    const validAnchor = anchorId && list.some((line) => line.id === anchorId) ? anchorId : null;
    const targetIdx = list.findIndex((line) => line.id === targetId);

    if (targetIdx === -1) {
      return {
        selectedIds: validCurrent,
        anchorId: validAnchor,
        primaryId: validCurrent[0] || null
      };
    }

    if (shiftKey) {
      let anchorIdx = validAnchor ? list.findIndex((line) => line.id === validAnchor) : -1;
      if (anchorIdx === -1 && validCurrent.length > 0) {
        anchorIdx = list.findIndex((line) => line.id === validCurrent[0]);
      }
      if (anchorIdx === -1) {
        anchorIdx = targetIdx;
      }
      const from = Math.min(anchorIdx, targetIdx);
      const to = Math.max(anchorIdx, targetIdx);
      return {
        selectedIds: list.slice(from, to + 1).map((line) => line.id),
        anchorId: list[anchorIdx].id,
        primaryId: targetId
      };
    }

    if (ctrlKey) {
      const nextSet = new Set(validCurrent);
      if (nextSet.has(targetId)) {
        nextSet.delete(targetId);
      } else {
        nextSet.add(targetId);
      }
      const nextIds = list.filter((line) => nextSet.has(line.id)).map((line) => line.id);
      const primaryId = nextSet.has(targetId) ? targetId : (nextIds[nextIds.length - 1] || null);
      return {
        selectedIds: nextIds,
        anchorId: primaryId,
        primaryId
      };
    }

    return {
      selectedIds: [targetId],
      anchorId: targetId,
      primaryId: targetId
    };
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
    parseFilenameTitle,
    resolveTrackMeta,
    syncShuffleQueue,
    LYRICS_FONT_PRESETS,
    resolveLyricsFontFamily,
    computeFloatingVisualTokens,
    LYRICS_SOURCE,
    isEmbeddedAudioSource,
    isPlainOnlyLyricsSource,
    isAiAnalyzedLyricsSource,
    resolvePlainLyricsSourceLabel,
    normalizePlainLyricsLines,
    extractPlainLyricsForForcedAlign,
    buildPlainLyricsPlaceholderLines,
    evaluateForcedAlignmentQuality,
    isResolvableConfidenceValue,
    summarizeForcedAlignmentIssues,
    resolveLyricLineIssues,
    formatRangeDetail,
    formatLowConfidenceNotice,
    describeLyricsBadgeState,
    describeAnalysisButtonsState,
    describeMoreMenuState,
    describeMainCtaState,
    describeLibraryLyricsStatus,
    DEFAULT_SHORTCUTS,
    formatShortcutLabel,
    applyShortcutAssignment,
    generateUniqueEditLineId,
    shiftSelectedLyricLines,
    insertLyricLine,
    splitLyricLine,
    mergeLyricLines,
    deleteLyricLines,
    computeNextSelectionRange
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }

  if (root) {
    root.lyricsCore = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
