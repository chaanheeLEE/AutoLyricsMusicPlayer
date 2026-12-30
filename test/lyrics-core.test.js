const test = require("node:test");
const assert = require("node:assert/strict");
const {
  escapeHtml,
  getActiveLineIndex,
  serializeLrc,
  serializeVtt,
  resolveTrackMeta,
  syncShuffleQueue,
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
  summarizeForcedAlignmentIssues,
  resolveLyricLineIssues,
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
} = require("../src/shared/lyrics-core");

const lyrics = [
  { id: "line_1", start: 0, end: 2, text: "first" },
  { id: "line_2", start: 2.5, end: 5, text: "second" }
];

test("finds the active lyric line with sync offset", () => {
  assert.equal(getActiveLineIndex(lyrics, 2, 0.5), 1);
  assert.equal(getActiveLineIndex(lyrics, 1, 0), 0);
});

test("serializes LRC and clamps negative timestamps", () => {
  assert.equal(serializeLrc(lyrics, 1).split("\n")[0], "[00:00.00]first");
});

test("serializes VTT cues", () => {
  const output = serializeVtt(lyrics, 0);
  assert.match(output, /^WEBVTT/);
  assert.match(output, /00:00:02.500 --> 00:00:05.000/);
});

test("resolves rich track metadata and falls back to filename", () => {
  const rich = resolveTrackMeta({
    fileName: "03_track.mp3",
    title: "Midnight Bloom",
    artist: "Luna Park",
    album: "Nightfall EP",
    trackNumber: 3,
    year: "2024",
    duration: 228.4,
    metadataLoaded: true
  });
  assert.equal(rich.title, "Midnight Bloom");
  assert.equal(rich.artist, "Luna Park");
  assert.equal(rich.album, "Nightfall EP");
  assert.equal(rich.trackNumber, 3);
  assert.equal(rich.duration, 228.4);

  const fallback = resolveTrackMeta("Luna Park - Slow Motion.flac");
  assert.equal(fallback.title, "Slow Motion");
  assert.equal(fallback.artist, "Luna Park");
  assert.equal(fallback.album, "");
});

test("syncShuffleQueue plays every other track once per cycle without repeating currentTrack", () => {
  const tracks = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }];
  let current = tracks[0];
  let queue = syncShuffleQueue(tracks, current, [], () => 0.42);

  assert.equal(queue.length, 3);
  assert.ok(!queue.includes(current));

  const cycleVisited = [];
  for (let i = 0; i < 3; i++) {
    const next = queue[0];
    assert.notEqual(next, current);
    cycleVisited.push(next);
    current = next;
    queue = queue.filter((t) => t !== current);
  }

  assert.equal(new Set(cycleVisited).size, 3);
  assert.equal(queue.length, 0);

  // When exhausted, new deck still avoids immediately replaying the current track
  const replenished = syncShuffleQueue(tracks, current, queue, () => 0.77);
  assert.equal(replenished.length, 3);
  assert.notEqual(replenished[0], current);

  // Prunes removed tracks and preserves remaining valid order
  const reducedPlaylist = tracks.filter((t) => t !== replenished[0]);
  const pruned = syncShuffleQueue(reducedPlaylist, current, replenished);
  assert.equal(pruned.length, 2);
  assert.ok(!pruned.includes(replenished[0]));
  assert.deepEqual(pruned, replenished.slice(1));
});

test("resolveLyricsFontFamily resolves presets, sanitizes custom fonts, and falls back safely", () => {
  assert.match(resolveLyricsFontFamily("default"), /Malgun Gothic/);
  assert.match(resolveLyricsFontFamily("serif"), /Noto Serif KR/);
  assert.match(resolveLyricsFontFamily("rounded"), /NanumSquareRound.*나눔스퀘어라운드/);
  assert.match(resolveLyricsFontFamily("mono"), /^"D2Coding"/);

  const custom = resolveLyricsFontFamily("custom", 'NanumMyeongjo, "Gowun Batang", sans-serif');
  assert.match(custom, /^"NanumMyeongjo", "Gowun Batang", sans-serif, "Malgun Gothic"/);

  // Unsafe characters are stripped and empty custom falls back to default
  const sanitized = resolveLyricsFontFamily("custom", 'Bad;Font{Name}');
  assert.match(sanitized, /^"BadFontName", "Malgun Gothic"/);
  assert.equal(resolveLyricsFontFamily("custom", "   "), resolveLyricsFontFamily("default"));
  assert.equal(resolveLyricsFontFamily("unknown-preset"), resolveLyricsFontFamily("default"));
});

test("lyricsSource helpers classify embedded, plain-only, and AI-analyzed sources consistently", () => {
  assert.equal(isEmbeddedAudioSource(LYRICS_SOURCE.EMBEDDED_LRC), true);
  assert.equal(isEmbeddedAudioSource(LYRICS_SOURCE.EMBEDDED_PLAIN), true);
  assert.equal(isEmbeddedAudioSource(LYRICS_SOURCE.TXT_PLAIN), false);
  assert.equal(isEmbeddedAudioSource(LYRICS_SOURCE.LRC), false);

  assert.equal(isPlainOnlyLyricsSource(LYRICS_SOURCE.EMBEDDED_PLAIN), true);
  assert.equal(isPlainOnlyLyricsSource(LYRICS_SOURCE.TXT_PLAIN), true);
  assert.equal(isPlainOnlyLyricsSource(LYRICS_SOURCE.USER_PLAIN), true);
  assert.equal(isPlainOnlyLyricsSource(LYRICS_SOURCE.LRC), false);

  // Non-AI sources must not trigger "AI 재분석"
  assert.equal(isAiAnalyzedLyricsSource(LYRICS_SOURCE.LRC, true), false);
  assert.equal(isAiAnalyzedLyricsSource(LYRICS_SOURCE.EXTERNAL_LRC, true), false);
  assert.equal(isAiAnalyzedLyricsSource(LYRICS_SOURCE.EMBEDDED_LRC, true), false);
  assert.equal(isAiAnalyzedLyricsSource(LYRICS_SOURCE.EMBEDDED_PLAIN, true), false);
  assert.equal(isAiAnalyzedLyricsSource(LYRICS_SOURCE.TXT_PLAIN, true), false);
  assert.equal(isAiAnalyzedLyricsSource(LYRICS_SOURCE.USER_PLAIN, true), false);
  assert.equal(isAiAnalyzedLyricsSource(LYRICS_SOURCE.WHISPER, false), false);

  // AI sources trigger "AI 재분석"
  assert.equal(isAiAnalyzedLyricsSource(LYRICS_SOURCE.WHISPER, true), true);
  assert.equal(LYRICS_SOURCE.FORCED_ALIGN, "forced_align");
  assert.equal(isAiAnalyzedLyricsSource(LYRICS_SOURCE.FORCED_ALIGN, true), true);
  assert.equal(isAiAnalyzedLyricsSource(LYRICS_SOURCE.GEMINI, true), true);
  assert.equal(isAiAnalyzedLyricsSource(LYRICS_SOURCE.GEMINI_ALIGN, true), true);

  assert.equal(resolvePlainLyricsSourceLabel(LYRICS_SOURCE.TXT_PLAIN), "로컬 텍스트(.txt) 가사");
  assert.equal(resolvePlainLyricsSourceLabel(LYRICS_SOURCE.USER_PLAIN), "직접 입력한 가사");
  assert.equal(resolvePlainLyricsSourceLabel(LYRICS_SOURCE.LRCLIB_CACHED), "온라인 공식 가사");
  assert.equal(resolvePlainLyricsSourceLabel(LYRICS_SOURCE.LRCLIB), "온라인 공식 가사");
  assert.equal(resolvePlainLyricsSourceLabel(LYRICS_SOURCE.EMBEDDED_PLAIN), "내장 가사");
  assert.equal(resolvePlainLyricsSourceLabel("embedded"), "내장 가사");
  assert.equal(resolvePlainLyricsSourceLabel(null), "저장된 가사 텍스트");
});

test("normalizePlainLyricsLines and buildPlainLyricsPlaceholderLines clean blank lines cleanly", () => {
  assert.deepEqual(normalizePlainLyricsLines("Line 1\r\n\r\n  Line 2  \n  \nLine 3"), ["Line 1", "Line 2", "Line 3"]);
  assert.deepEqual(normalizePlainLyricsLines(["  A ", "", null, "B"]), ["A", "B"]);
  assert.deepEqual(buildPlainLyricsPlaceholderLines("One\nTwo"), [
    { id: "plain_001", start: 0, end: 0, text: "One" },
    { id: "plain_002", start: 0, end: 0, text: "Two" }
  ]);
});

test("evaluateForcedAlignmentQuality detects high confidence, unaligned tails, low averages, and many weak lines", () => {
  assert.deepEqual(evaluateForcedAlignmentQuality([]), {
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
  });

  const noConfidence = evaluateForcedAlignmentQuality([
    { text: "line without metric 1" },
    { text: "line without metric 2" }
  ]);
  assert.equal(noConfidence.totalCount, 2);
  assert.equal(noConfidence.isLowConfidence, false);
  assert.equal(noConfidence.reason, null);
  assert.equal(noConfidence.unalignedRange, null);
  assert.equal(noConfidence.lowConfidenceRange, null);

  const healthy = evaluateForcedAlignmentQuality([
    { confidence: 0.72 },
    { confidence: 0.65 },
    { confidence: 0.51 },
    { confidence: 0.80 }
  ]);
  assert.equal(healthy.isLowConfidence, false);
  assert.equal(healthy.reason, null);

  const unalignedTail = evaluateForcedAlignmentQuality([
    { start: 10, end: 14, confidence: 0.8 },
    { start: 15, end: 19, confidence: 0.7 },
    { start: 20, end: 24, confidence: 0.6 },
    { start: 25, end: 29, confidence: 0.5 },
    { start: 120, end: 135, confidence: 0 }
  ]);
  assert.equal(unalignedTail.isLowConfidence, true);
  assert.equal(unalignedTail.reason, "unaligned_tail");
  assert.deepEqual(unalignedTail.unalignedRange, {
    startLine: 5,
    endLine: 5,
    startTime: 120,
    endTime: 135,
    count: 1,
    blockCount: 1,
    isTail: true
  });

  const unalignedMiddle = evaluateForcedAlignmentQuality([
    { start: 5, end: 10, confidence: 0.8 },
    { start: 12, end: 15, confidence: 0 },
    { start: 16, end: 22, confidence: 0 },
    { start: 30, end: 35, confidence: 0.8 },
    { start: 40, end: 45, confidence: 0.8 },
    { start: 50, end: 55, confidence: 0.8 },
    { start: 60, end: 65, confidence: 0.8 },
    { start: 70, end: 75, confidence: 0.8 }
  ]);
  assert.equal(unalignedMiddle.reason, "unaligned_tail");
  assert.equal(unalignedMiddle.unalignedRange.startLine, 2);
  assert.equal(unalignedMiddle.unalignedRange.endLine, 3);
  assert.equal(unalignedMiddle.unalignedRange.isTail, false);

  const lowAvg = evaluateForcedAlignmentQuality([
    { confidence: 0.1 },
    { confidence: 0.25 },
    { confidence: 0.28 },
    { confidence: 0.3 }
  ]);
  assert.equal(lowAvg.isLowConfidence, true);
  assert.equal(lowAvg.reason, "low_average_confidence");

  const manyWeak = evaluateForcedAlignmentQuality([
    { confidence: 0.9 },
    { confidence: 0.9 },
    { confidence: 0.8 },
    { confidence: 0.2 },
    { confidence: 0.2 },
    { confidence: 0.2 },
    { confidence: 0.2 },
    { confidence: 0.2 },
    { confidence: 0.2 },
    { confidence: 0.2 }
  ]);
  assert.equal(manyWeak.isLowConfidence, true);
  assert.equal(manyWeak.reason, "many_low_confidence_lines");
});

test("describeLyricsBadgeState distinguishes sync sources, low confidence warning, and plain-only sources", () => {
  assert.deepEqual(describeLyricsBadgeState({ hasTrack: false }), { text: "대기 중", variant: "" });
  assert.deepEqual(
    describeLyricsBadgeState({ hasTrack: true, isFileMissing: true, lyricsCount: 5 }),
    { text: "파일 유실됨", variant: "error" }
  );
  assert.deepEqual(describeLyricsBadgeState({ hasTrack: true, isTranscribing: true }), { text: "가사 처리 중…", variant: "analyzing" });
  assert.deepEqual(
    describeLyricsBadgeState({ hasTrack: true, lyricsCount: 12, lyricsSource: LYRICS_SOURCE.FORCED_ALIGN, isLowConfidence: false }),
    { text: "싱크 완료 (12줄)", variant: "ready" }
  );
  assert.deepEqual(
    describeLyricsBadgeState({ hasTrack: true, lyricsCount: 12, lyricsSource: LYRICS_SOURCE.FORCED_ALIGN, isLowConfidence: true }),
    { text: "싱크 확인 필요 (12줄)", variant: "warning" }
  );
  assert.deepEqual(
    describeLyricsBadgeState({ hasTrack: true, lyricsCount: 10, lyricsSource: LYRICS_SOURCE.GEMINI_ALIGN }),
    { text: "AI 보정 완료 (10줄)", variant: "ready" }
  );
  assert.deepEqual(
    describeLyricsBadgeState({ hasTrack: true, lyricsCount: 10, lyricsSource: LYRICS_SOURCE.WHISPER }),
    { text: "AI 전사 (10줄)", variant: "ready" }
  );
  assert.deepEqual(
    describeLyricsBadgeState({ hasTrack: true, lyricsCount: 10, lyricsSource: LYRICS_SOURCE.GEMINI }),
    { text: "AI 전사 (10줄)", variant: "ready" }
  );
  assert.deepEqual(
    describeLyricsBadgeState({ hasTrack: true, lyricsCount: 10, lyricsSource: LYRICS_SOURCE.EMBEDDED_LRC }),
    { text: "내장 싱크 가사 (10줄)", variant: "ready" }
  );
  assert.deepEqual(
    describeLyricsBadgeState({ hasTrack: true, lyricsCount: 10, lyricsSource: LYRICS_SOURCE.EXTERNAL_LRC }),
    { text: "외부 LRC 가사 (10줄)", variant: "ready" }
  );
  assert.deepEqual(
    describeLyricsBadgeState({ hasTrack: true, plainLyricsCount: 8, plainLyricsSource: LYRICS_SOURCE.USER_PLAIN }),
    { text: "직접 입력한 가사 (8줄)", variant: "" }
  );
  assert.deepEqual(describeLyricsBadgeState({ hasTrack: true }), { text: "가사 없음", variant: "" });
});

test("describeAnalysisButtonsState labels sync and align actions clearly", () => {
  const plainLocal = describeAnalysisButtonsState({
    hasTrack: true,
    sttEngine: "whisper",
    hasGeminiKey: false,
    lyricsCount: 0,
    plainLyricsCount: 10
  });
  assert.equal(plainLocal.analyze.label, "가사 싱크 맞추기");
  assert.equal(plainLocal.analyze.reanalyze, false);
  assert.equal(plainLocal.align.show, false);
  assert.equal(plainLocal.align.disabled, true);

  // Forced-align output uses id "align_001", which previously tricked the old prefix check into showing "AI 가사 다시 보정".
  const forcedAligned = describeAnalysisButtonsState({
    hasTrack: true,
    sttEngine: "whisper",
    hasGeminiKey: true,
    lyricsCount: 10,
    lyricsSource: LYRICS_SOURCE.FORCED_ALIGN,
    plainLyricsCount: 10,
    alignSuggested: true
  });
  assert.equal(forcedAligned.analyze.label, "싱크 다시 맞추기");
  assert.equal(forcedAligned.analyze.reanalyze, true);
  assert.equal(forcedAligned.align.label, "AI 가사 보정");
  assert.equal(forcedAligned.align.show, true);
  assert.equal(forcedAligned.align.realign, false);
  assert.equal(forcedAligned.align.suggested, false);

  const geminiAligned = describeAnalysisButtonsState({
    hasTrack: true,
    sttEngine: "whisper",
    hasGeminiKey: true,
    lyricsCount: 10,
    lyricsSource: LYRICS_SOURCE.GEMINI_ALIGN
  });
  assert.equal(geminiAligned.align.label, "AI 가사 다시 보정");
  assert.equal(geminiAligned.align.realign, true);

  const whisperSuggested = describeAnalysisButtonsState({
    hasTrack: true,
    sttEngine: "whisper",
    hasGeminiKey: true,
    lyricsCount: 10,
    lyricsSource: LYRICS_SOURCE.WHISPER,
    alignSuggested: true
  });
  assert.equal(whisperSuggested.align.suggested, true);
  assert.equal(whisperSuggested.align.disabled, false);
});

test("describeMainCtaState selects the highest-leverage next action per track state", () => {
  assert.deepEqual(describeMainCtaState({ hasTrack: false }), {
    action: "none",
    label: "",
    title: "",
    tone: "ghost",
    disabled: true,
    showPrimaryBtn: false,
    showInlinePlainBtn: false,
    showMoreBtn: false,
    quietMoreBtn: true
  });

  const transcribing = describeMainCtaState({ hasTrack: true, isTranscribing: true });
  assert.equal(transcribing.action, "cancel");
  assert.equal(transcribing.label, "작업 취소");
  assert.equal(transcribing.showPrimaryBtn, true);

  const missingFile = describeMainCtaState({ hasTrack: true, isFileMissing: true });
  assert.equal(missingFile.tone, "danger");
  assert.equal(missingFile.showPrimaryBtn, true);

  const emptyTrack = describeMainCtaState({ hasTrack: true, lyricsCount: 0, plainLyricsCount: 0 });
  assert.equal(emptyTrack.action, "analyze");
  assert.equal(emptyTrack.label, "가사 자동 생성");
  assert.equal(emptyTrack.tone, "primary");
  assert.equal(emptyTrack.showPrimaryBtn, true);
  assert.equal(emptyTrack.showInlinePlainBtn, true);

  const plainReady = describeMainCtaState({ hasTrack: true, lyricsCount: 0, plainLyricsCount: 12 });
  assert.equal(plainReady.label, "가사 싱크 맞추기");
  assert.equal(plainReady.tone, "primary");
  assert.equal(plainReady.showPrimaryBtn, true);
  assert.equal(plainReady.showInlinePlainBtn, false);

  const plainGemini = describeMainCtaState({ hasTrack: true, sttEngine: "gemini", lyricsCount: 0, plainLyricsCount: 12 });
  assert.equal(plainGemini.label, "AI 전사");
  assert.equal(plainGemini.showPrimaryBtn, true);

  const lowConf = describeMainCtaState({
    hasTrack: true,
    lyricsCount: 20,
    lyricsSource: LYRICS_SOURCE.FORCED_ALIGN,
    isLowConfidence: true
  });
  assert.equal(lowConf.action, "plain_modal");
  assert.equal(lowConf.label, "가사 텍스트 수정");
  assert.equal(lowConf.tone, "warning");
  assert.equal(lowConf.showPrimaryBtn, true);

  const whisperOnly = describeMainCtaState({
    hasTrack: true,
    lyricsCount: 20,
    lyricsSource: LYRICS_SOURCE.WHISPER,
    plainLyricsCount: 0
  });
  assert.equal(whisperOnly.action, "plain_modal");
  assert.equal(whisperOnly.label, "가사 입력해 싱크 맞추기");
  assert.equal(whisperOnly.tone, "subtle");
  assert.equal(whisperOnly.showPrimaryBtn, true);

  const syncedHealthy = describeMainCtaState({
    hasTrack: true,
    lyricsCount: 20,
    lyricsSource: LYRICS_SOURCE.FORCED_ALIGN,
    isLowConfidence: false
  });
  assert.equal(syncedHealthy.action, "none");
  assert.equal(syncedHealthy.showPrimaryBtn, false);
  assert.equal(syncedHealthy.showMoreBtn, true);
  assert.equal(syncedHealthy.quietMoreBtn, true);

  const whisperAlignSuggested = describeMainCtaState({
    hasTrack: true,
    lyricsCount: 20,
    lyricsSource: LYRICS_SOURCE.WHISPER,
    plainLyricsCount: 20,
    hasGeminiKey: true,
    alignSuggested: true
  });
  assert.equal(whisperAlignSuggested.action, "align");
  assert.equal(whisperAlignSuggested.label, "AI 가사 보정");
  assert.equal(whisperAlignSuggested.tone, "primary");
  assert.equal(whisperAlignSuggested.showPrimaryBtn, true);
});

test("describeLibraryLyricsStatus classifies synced, warning, plain, and none states consistently", () => {
  assert.deepEqual(describeLibraryLyricsStatus(), { kind: "none", label: "N", tooltip: "가사 없음" });
  assert.deepEqual(
    describeLibraryLyricsStatus({ plainLyricsCount: 8 }),
    { kind: "none", label: "N", tooltip: "텍스트 가사 (싱크 미완료)" }
  );
  assert.deepEqual(
    describeLibraryLyricsStatus({ lyricsCount: 8, lyricsSource: LYRICS_SOURCE.USER_PLAIN }),
    { kind: "none", label: "N", tooltip: "텍스트 가사 (싱크 미완료)" }
  );
  assert.deepEqual(
    describeLibraryLyricsStatus({
      lyricsCount: 12,
      lyricsSource: LYRICS_SOURCE.FORCED_ALIGN,
      isLowConfidence: true,
      syncReviewed: false
    }),
    { kind: "warning", label: "!", tooltip: "싱크 확인 필요" }
  );
  assert.deepEqual(
    describeLibraryLyricsStatus({
      lyricsCount: 12,
      lyricsSource: LYRICS_SOURCE.FORCED_ALIGN,
      isLowConfidence: true,
      syncReviewed: true
    }),
    { kind: "synced", label: "Y", tooltip: "싱크 완료" }
  );
  assert.deepEqual(
    describeLibraryLyricsStatus({ lyricsCount: 12, lyricsSource: LYRICS_SOURCE.WHISPER }),
    { kind: "synced", label: "Y", tooltip: "싱크 완료" }
  );
});

test("formatLowConfidenceNotice formats line and time ranges for tail, middle, intro, and low-average notices", () => {
  assert.equal(formatLowConfidenceNotice(null), "");
  assert.equal(formatLowConfidenceNotice({ isLowConfidence: false }), "");

  const tailQuality = evaluateForcedAlignmentQuality([
    { start: 10, end: 15, confidence: 0.8 },
    { start: 20, end: 25, confidence: 0.8 },
    { start: 30, end: 35, confidence: 0.8 },
    { start: 130, end: 140, confidence: 0 },
    { start: 145, end: 160, confidence: 0 }
  ]);
  const tailMsg = formatLowConfidenceNotice(tailQuality);
  assert.match(tailMsg, /후반부 싱크가 어긋납니다/);
  assert.match(tailMsg, /4~5번 줄/);
  assert.match(tailMsg, /2:10~2:40/);

  const introQuality = evaluateForcedAlignmentQuality([
    { start: 2, end: 4, confidence: 0 },
    { start: 20, end: 25, confidence: 0.8 },
    { start: 30, end: 35, confidence: 0.8 },
    { start: 40, end: 45, confidence: 0.8 },
    { start: 50, end: 55, confidence: 0.8 }
  ]);
  const introMsg = formatLowConfidenceNotice(introQuality);
  assert.match(introMsg, /초반부 싱크가 어긋납니다/);
  assert.match(introMsg, /1번 줄 · 0:02 부근/);

  const weakQuality = evaluateForcedAlignmentQuality([
    { start: 12, end: 18, confidence: 0.1 },
    { start: 19, end: 25, confidence: 0.2 },
    { start: 30, end: 35, confidence: 0.25 },
    { start: 40, end: 45, confidence: 0.3 }
  ]);
  const weakMsg = formatLowConfidenceNotice(weakQuality);
  assert.match(weakMsg, /싱크 정확도가 낮습니다/);
  assert.match(weakMsg, /주요 확인 구간: 1~2번 줄 · 0:12~0:25/);
});

test("computeFloatingVisualTokens synchronizes surface opacity, zero-opacity border hide, hover minimum, and contrast shadow", () => {
  const transparentTokens = computeFloatingVisualTokens({
    floatingBgColor: "#112233",
    floatingFontColor: "#ffffff",
    floatingOpacity: 0,
    floatingAlign: "right",
    floatingFontSize: 22
  });
  assert.equal(transparentTokens.bgColor, "#112233");
  assert.equal(transparentTokens.fontColor, "#ffffff");
  assert.equal(transparentTokens.opacity, 0);
  assert.equal(transparentTokens.borderOpacity, 0);
  assert.equal(transparentTokens.controlsBgOpacity, 0);
  assert.equal(transparentTokens.controlsHoverBgOpacity, 0.72);
  assert.equal(transparentTokens.controlsHoverBorderOpacity, 0.18);
  assert.equal(transparentTokens.backdropBlur, "0px");
  assert.equal(transparentTokens.align, "right");
  assert.equal(transparentTokens.controlsPosition, "bottom-left");
  assert.equal(transparentTokens.fontSize, 22);
  assert.match(transparentTokens.textShadow, /rgba\(0, 0, 0, 0\.72\)/);

  const topRightTokens = computeFloatingVisualTokens({
    floatingControlsPosition: "top-right",
    floatingAlign: "center"
  });
  assert.equal(topRightTokens.controlsPosition, "top-right");
  assert.equal(topRightTokens.align, "center");

  const invalidPosTokens = computeFloatingVisualTokens({
    controlsPosition: "middle-nowhere"
  });
  assert.equal(invalidPosTokens.controlsPosition, "bottom-left");

  const lightTokens = computeFloatingVisualTokens({
    bgColor: "#ffffff",
    fontColor: "#111111",
    opacity: 0.9
  });
  assert.equal(lightTokens.controlsBgOpacity, 0.9);
  assert.equal(lightTokens.controlsHoverBgOpacity, 0.9);
  assert.equal(lightTokens.backdropBlur, "12px");
  assert.match(lightTokens.textShadow, /rgba\(0, 0, 0, 0\.18\)/);

  const darkTextOnTransparent = computeFloatingVisualTokens({
    bgColor: "#ffffff",
    fontColor: "#111111",
    opacity: 0.1
  });
  assert.match(darkTextOnTransparent.textShadow, /rgba\(255, 255, 255, 0\.72\)/);
});

test("describeMoreMenuState exposes fallback STT and fallback STT+align actions according to engine and API key", () => {
  const localNoKey = describeMoreMenuState({
    hasTrack: true,
    sttEngine: "whisper",
    hasGeminiKey: false,
    lyricsCount: 10,
    lyricsSource: LYRICS_SOURCE.FORCED_ALIGN,
    plainLyricsCount: 10
  });
  assert.equal(localNoKey.reanalyze.label, "싱크 다시 맞추기");
  assert.equal(localNoKey.fallbackStt.show, true);
  assert.equal(localNoKey.fallbackStt.label, "AI 전사");
  assert.equal(localNoKey.fallbackStt.disabled, false);
  assert.equal(localNoKey.fallbackSttAlign.show, false);
  assert.equal(localNoKey.align.show, false);
  assert.equal(localNoKey.align.disabled, true);

  const localWithKey = describeMoreMenuState({
    hasTrack: true,
    sttEngine: "whisper",
    hasGeminiKey: true,
    lyricsCount: 10,
    lyricsSource: LYRICS_SOURCE.FORCED_ALIGN
  });
  assert.equal(localWithKey.fallbackStt.show, true);
  assert.equal(localWithKey.fallbackSttAlign.show, true);
  assert.equal(localWithKey.fallbackSttAlign.label, "AI 전사 후 보정");
  assert.equal(localWithKey.fallbackSttAlign.disabled, false);
  assert.equal(localWithKey.align.show, true);
  assert.equal(localWithKey.align.disabled, false);

  const geminiWithKey = describeMoreMenuState({
    hasTrack: true,
    sttEngine: "gemini",
    hasGeminiKey: true,
    lyricsCount: 0
  });
  assert.equal(geminiWithKey.fallbackStt.show, false);
  assert.equal(geminiWithKey.fallbackSttAlign.show, true);
  assert.equal(geminiWithKey.align.show, true);
  assert.equal(geminiWithKey.align.disabled, true);
});

test("extractPlainLyricsForForcedAlign prefers embeddedPlainLyrics, reuses non-STT lyrics, and rejects whisper/gemini text", () => {
  assert.deepEqual(extractPlainLyricsForForcedAlign(null), { lines: [], source: null });
  assert.deepEqual(
    extractPlainLyricsForForcedAlign({
      embeddedPlainLyrics: ["  Official 1  ", "", "Official 2"],
      plainLyricsSource: LYRICS_SOURCE.USER_PLAIN,
      lyrics: [{ text: "Old line" }],
      metadata: { source: LYRICS_SOURCE.WHISPER }
    }),
    { lines: ["Official 1", "Official 2"], source: LYRICS_SOURCE.USER_PLAIN }
  );
  assert.deepEqual(
    extractPlainLyricsForForcedAlign({
      lyrics: [{ text: "Synced 1" }, { text: "Synced 2" }],
      metadata: { source: LYRICS_SOURCE.EMBEDDED_LRC },
      hasEmbeddedLyrics: true
    }),
    { lines: ["Synced 1", "Synced 2"], source: LYRICS_SOURCE.EMBEDDED_PLAIN }
  );
  assert.deepEqual(
    extractPlainLyricsForForcedAlign({
      lyrics: [{ text: "STT guessed 1" }],
      metadata: { source: LYRICS_SOURCE.WHISPER }
    }),
    { lines: [], source: null }
  );
  assert.deepEqual(
    extractPlainLyricsForForcedAlign({
      lyrics: [{ text: "Gemini guessed 1" }],
      metadata: { source: LYRICS_SOURCE.GEMINI }
    }),
    { lines: [], source: null }
  );
});

test("escapeHtml safely handles zero, null/undefined, and HTML special characters", () => {
  assert.equal(escapeHtml(0), "0");
  assert.equal(escapeHtml(null), "");
  assert.equal(escapeHtml(undefined), "");
  assert.equal(escapeHtml('"><img src=x onerror=1>'), "&quot;&gt;&lt;img src=x onerror=1&gt;");
});

test("DEFAULT_SHORTCUTS has unique keys for playback and WASD+QER edit actions and applyShortcutAssignment resolves conflicts", () => {
  const entries = Object.entries(DEFAULT_SHORTCUTS);
  assert.equal(entries.length, 16);
  const codes = entries.map(([, code]) => code);
  assert.equal(new Set(codes).size, 16);
  assert.equal(DEFAULT_SHORTCUTS.editPrevLine, "KeyW");
  assert.equal(DEFAULT_SHORTCUTS.editNextLine, "KeyS");
  assert.equal(DEFAULT_SHORTCUTS.editSyncDec1, "KeyA");
  assert.equal(DEFAULT_SHORTCUTS.editSyncInc1, "KeyD");
  assert.equal(DEFAULT_SHORTCUTS.editSyncDec5, "KeyQ");
  assert.equal(DEFAULT_SHORTCUTS.editSyncInc5, "KeyE");
  assert.equal(DEFAULT_SHORTCUTS.editSyncCurrent, "KeyR");

  const base = { ...DEFAULT_SHORTCUTS };
  const reassigned = applyShortcutAssignment(base, "editSyncDec1", "KeyM");
  assert.equal(reassigned.assignedKey, "KeyM");
  assert.equal(reassigned.clearedAction, "toggleMute");
  assert.equal(reassigned.shortcuts.editSyncDec1, "KeyM");
  assert.equal(reassigned.shortcuts.toggleMute, "");
  assert.equal(base.toggleMute, "KeyM");

  const clearedNone = applyShortcutAssignment(reassigned.shortcuts, "editSyncDec1", "None");
  assert.equal(clearedNone.shortcuts.editSyncDec1, "");
  assert.equal(clearedNone.clearedAction, null);

  const clearedEmpty = applyShortcutAssignment(base, "editSyncCurrent", "  ");
  assert.equal(clearedEmpty.shortcuts.editSyncCurrent, "");
  assert.equal(clearedEmpty.assignedKey, "");

  assert.equal(formatShortcutLabel("KeyM"), "M");
  assert.equal(formatShortcutLabel("Digit1"), "1");
  assert.equal(formatShortcutLabel("Numpad1"), "Num 1");
  assert.equal(formatShortcutLabel("ArrowLeft"), "←");
  assert.equal(formatShortcutLabel("BracketLeft"), "[");
  assert.equal(formatShortcutLabel(""), "None");
  assert.equal(formatShortcutLabel("None"), "None");
  assert.equal(formatShortcutLabel("F5"), "F5");
});

test("shiftSelectedLyricLines shifts only selected lines, clamps at zero, and keeps input immutable", () => {
  const source = [
    { id: "l1", start: 0.2, end: 1.0, text: "A" },
    { id: "l2", start: 2.0, end: 3.5, text: "B" },
    { id: "l3", start: 5.0, end: 6.0, text: "C" }
  ];
  const res = shiftSelectedLyricLines(source, new Set(["l1", "l3"]), -0.5);
  assert.equal(res.movedCount, 2);
  assert.equal(res.lyrics[0].start, 0);
  assert.equal(res.lyrics[0].end, 0.5);
  assert.equal(res.lyrics[1].start, 2.0);
  assert.equal(res.lyrics[2].start, 4.5);
  assert.equal(res.lyrics[2].end, 5.5);
  assert.equal(source[0].start, 0.2);

  const noSelection = shiftSelectedLyricLines(source, [], 0.5);
  assert.equal(noSelection.movedCount, 0);
});

test("insertLyricLine handles midpoint, tail, empty lyrics, and unique ID generation", () => {
  const source = [
    { id: "edit_001", start: 2.0, end: 4.0, text: "First" },
    { id: "edit_002", start: 6.0, end: 8.0, text: "Second" }
  ];
  assert.equal(generateUniqueEditLineId(source), "edit_003");

  const mid = insertLyricLine(source, "edit_001", { text: "Mid" });
  assert.equal(mid.insertedIndex, 1);
  assert.equal(mid.insertedLine.id, "edit_003");
  assert.equal(mid.insertedLine.start, 4.0);
  assert.equal(mid.lyrics.length, 3);

  const tail = insertLyricLine(source, null);
  assert.equal(tail.insertedIndex, 2);
  assert.equal(tail.insertedLine.start, 7.0);

  const empty = insertLyricLine([], null, { currentTime: 10.5, syncOffset: 0.5 });
  assert.equal(empty.insertedIndex, 0);
  assert.equal(empty.insertedLine.start, 10.0);
});

test("splitLyricLine supports explicit offset, whitespace fallback, hard midpoint, proportional timing, and guards", () => {
  const source = [
    { id: "s1", start: 10.0, end: 14.0, text: "hello world again" },
    { id: "s2", start: 14.0, end: 16.0, text: "다음줄" }
  ];

  const explicit = splitLyricLine(source, "s1", 5);
  assert.equal(explicit.ok, true);
  assert.equal(explicit.firstLine.text, "hello");
  assert.equal(explicit.secondLine.text, "world again");
  assert.ok(explicit.secondLine.start > 10.0 && explicit.secondLine.start < 14.0);
  assert.equal(explicit.firstLine.end, explicit.secondLine.start);

  const autoWs = splitLyricLine(source, "s1", null);
  assert.equal(autoWs.ok, true);
  assert.equal(autoWs.firstLine.text, "hello");
  assert.equal(autoWs.secondLine.text, "world again");

  const noSpace = splitLyricLine([{ id: "ns1", start: 5.0, end: 7.0, text: "가나다라" }], "ns1", null);
  assert.equal(noSpace.ok, true);
  assert.equal(noSpace.firstLine.text, "가나");
  assert.equal(noSpace.secondLine.text, "다라");
  assert.equal(noSpace.secondLine.start, 6.5);

  assert.equal(splitLyricLine(source, "missing").ok, false);
  assert.equal(splitLyricLine([{ id: "one", start: 0, end: 1, text: "A" }], "one").ok, false);
});

test("mergeLyricLines merges multiple lines, auto-merges single line with next, and guards last line", () => {
  const source = [
    { id: "m1", start: 1.0, end: 2.0, text: "One" },
    { id: "m2", start: 2.0, end: 4.0, text: "Two" },
    { id: "m3", start: 4.0, end: 6.0, text: "Three" }
  ];

  const multi = mergeLyricLines(source, ["m1", "m3"]);
  assert.equal(multi.ok, true);
  assert.equal(multi.mergedCount, 2);
  assert.equal(multi.mergedLine.start, 1.0);
  assert.equal(multi.mergedLine.end, 6.0);
  assert.equal(multi.mergedLine.text, "One Three");
  assert.equal(multi.lyrics.length, 2);

  const singleNext = mergeLyricLines(source, ["m1"]);
  assert.equal(singleNext.ok, true);
  assert.equal(singleNext.mergedCount, 2);
  assert.equal(singleNext.mergedLine.text, "One Two");
  assert.equal(singleNext.lyrics.length, 2);

  const lastOnly = mergeLyricLines(source, ["m3"]);
  assert.equal(lastOnly.ok, false);
  assert.equal(lastOnly.reason, "need_next_or_multiple");
});

test("deleteLyricLines deletes single or multiple lines, selects neighbor, and returns null when empty", () => {
  const source = [
    { id: "d1", start: 1, end: 2, text: "1" },
    { id: "d2", start: 2, end: 3, text: "2" },
    { id: "d3", start: 3, end: 4, text: "3" }
  ];

  const single = deleteLyricLines(source, ["d2"]);
  assert.equal(single.deletedCount, 1);
  assert.equal(single.nextSelectedId, "d3");
  assert.deepEqual(single.lyrics.map((l) => l.id), ["d1", "d3"]);

  const tail = deleteLyricLines(source, ["d2", "d3"]);
  assert.equal(tail.deletedCount, 2);
  assert.equal(tail.nextSelectedId, "d1");

  const all = deleteLyricLines(source, ["d1", "d2", "d3"]);
  assert.equal(all.deletedCount, 3);
  assert.equal(all.lyrics.length, 0);
  assert.equal(all.nextSelectedId, null);
});

test("computeNextSelectionRange handles single click, Ctrl toggle, and Shift forward/backward range", () => {
  const source = [
    { id: "a" },
    { id: "b" },
    { id: "c" },
    { id: "d" }
  ];

  const single = computeNextSelectionRange(source, ["b", "c"], "b", "d");
  assert.deepEqual(single, { selectedIds: ["d"], anchorId: "d", primaryId: "d" });

  const ctrlAdd = computeNextSelectionRange(source, ["a"], "a", "c", { ctrlKey: true });
  assert.deepEqual(ctrlAdd, { selectedIds: ["a", "c"], anchorId: "c", primaryId: "c" });

  const ctrlRemove = computeNextSelectionRange(source, ["a", "c"], "c", "a", { ctrlKey: true });
  assert.deepEqual(ctrlRemove, { selectedIds: ["c"], anchorId: "c", primaryId: "c" });

  const shiftFwd = computeNextSelectionRange(source, ["b"], "b", "d", { shiftKey: true });
  assert.deepEqual(shiftFwd, { selectedIds: ["b", "c", "d"], anchorId: "b", primaryId: "d" });

  const shiftBwd = computeNextSelectionRange(source, ["c"], "c", "a", { shiftKey: true });
  assert.deepEqual(shiftBwd, { selectedIds: ["a", "b", "c"], anchorId: "c", primaryId: "a" });
});

test("summarizeForcedAlignmentIssues tracks partial vs full resolution and describeLibraryLyricsStatus gates Y until resolved", () => {
  const lines = [
    { id: "a", start: 1, end: 2, text: "OK", confidence: 0.9 },
    { id: "b", start: 3, end: 4, text: "Zero 1", confidence: 0 },
    { id: "c", start: 5, end: 6, text: "Weak 1", confidence: 0.1 }
  ];

  // Unresolved -> hasIssues true, 2 unresolved issues (major)
  const initial = summarizeForcedAlignmentIssues(lines, LYRICS_SOURCE.FORCED_ALIGN, false);
  assert.equal(initial.hasIssues, true);
  assert.equal(initial.severity, "major");
  assert.equal(initial.unresolvedCount, 2);
  assert.equal(initial.resolvedCount, 0);
  assert.equal(initial.allResolved, false);
  assert.deepEqual(initial.unresolvedIds, ["b", "c"]);
  assert.equal(initial.issueById.b.kind, "unaligned");
  assert.equal(initial.issueById.c.kind, "low_confidence");

  assert.deepEqual(
    describeLibraryLyricsStatus({
      lyricsCount: 3,
      lyricsSource: LYRICS_SOURCE.FORCED_ALIGN,
      isLowConfidence: initial.hasIssues,
      syncReviewed: false,
      unresolvedIssueCount: initial.unresolvedCount,
      issueSeverity: initial.severity
    }),
    { kind: "warning", label: "!", tooltip: "싱크 확인 필요 (미해결 2줄)" }
  );

  // Adjusting one line resolves only that line
  const shifted = shiftSelectedLyricLines(lines, ["b"], 0.1);
  assert.equal(shifted.lyrics[1].syncResolved, true);
  assert.equal(shifted.lyrics[2].syncResolved, undefined);

  const partial = summarizeForcedAlignmentIssues(shifted.lyrics, LYRICS_SOURCE.FORCED_ALIGN, false);
  assert.equal(partial.hasIssues, true);
  assert.equal(partial.unresolvedCount, 1);
  assert.equal(partial.resolvedCount, 1);
  assert.equal(partial.allResolved, false);
  assert.deepEqual(
    describeLibraryLyricsStatus({
      lyricsCount: 3,
      lyricsSource: LYRICS_SOURCE.FORCED_ALIGN,
      isLowConfidence: partial.hasIssues,
      syncReviewed: false,
      unresolvedIssueCount: partial.unresolvedCount
    }),
    { kind: "warning", label: "!", tooltip: "싱크 확인 필요 (미해결 1줄)" }
  );

  // Resolving remaining issue promotes to allResolved & Y
  const resolved = resolveLyricLineIssues(shifted.lyrics, ["c"]);
  assert.equal(resolved.resolvedCount, 1);
  const done = summarizeForcedAlignmentIssues(resolved.lyrics, LYRICS_SOURCE.FORCED_ALIGN, false);
  assert.equal(done.hasIssues, false);
  assert.equal(done.unresolvedCount, 0);
  assert.equal(done.resolvedCount, 2);
  assert.equal(done.allResolved, true);
  assert.deepEqual(
    describeLibraryLyricsStatus({
      lyricsCount: 3,
      lyricsSource: LYRICS_SOURCE.FORCED_ALIGN,
      isLowConfidence: done.hasIssues,
      syncReviewed: false,
      unresolvedIssueCount: done.unresolvedCount
    }),
    { kind: "synced", label: "Y", tooltip: "싱크 완료" }
  );
});

test("summarizeForcedAlignmentIssues avoids permanent ! deadlock when low_average_confidence lines are in 0.25..0.29", () => {
  const lines = [
    { id: "l1", start: 1, end: 2, text: "A", confidence: 0.28 },
    { id: "l2", start: 3, end: 4, text: "B", confidence: 0.28 },
    { id: "l3", start: 5, end: 6, text: "C", confidence: 0.28 }
  ];

  const initial = summarizeForcedAlignmentIssues(lines, LYRICS_SOURCE.FORCED_ALIGN, false);
  assert.equal(initial.hasIssues, true);
  assert.equal(initial.unresolvedCount, 3);
  assert.equal(initial.allResolved, false);
  assert.deepEqual(initial.unresolvedIds, ["l1", "l2", "l3"]);
  assert.equal(initial.issueById.l1.kind, "low_confidence");

  // Shifting l1 resolves it; resolving l2 and l3 clears the warning completely
  const shifted = shiftSelectedLyricLines(lines, ["l1"], 0.1);
  assert.equal(shifted.lyrics[0].syncResolved, true);
  const partial = summarizeForcedAlignmentIssues(shifted.lyrics, LYRICS_SOURCE.FORCED_ALIGN, false);
  assert.equal(partial.hasIssues, true);
  assert.equal(partial.unresolvedCount, 2);

  const resolved = resolveLyricLineIssues(shifted.lyrics, ["l2", "l3"]);
  assert.equal(resolved.resolvedCount, 2);
  const done = summarizeForcedAlignmentIssues(resolved.lyrics, LYRICS_SOURCE.FORCED_ALIGN, false);
  assert.equal(done.hasIssues, false);
  assert.equal(done.severity, "none");
  assert.equal(done.unresolvedCount, 0);
  assert.equal(done.allResolved, true);
});

test("summarizeForcedAlignmentIssues classifies sparse zero-confidence lines as minor (?) and major otherwise", () => {
  const minorLines = Array.from({ length: 10 }, (_, idx) => ({
    id: `m${idx + 1}`,
    start: idx * 10 + 1,
    end: idx * 10 + 5,
    text: `Line ${idx + 1}`,
    confidence: idx === 9 ? 0 : 0.9
  }));
  const minor = summarizeForcedAlignmentIssues(minorLines, LYRICS_SOURCE.FORCED_ALIGN, false);
  assert.equal(minor.hasIssues, true);
  assert.equal(minor.severity, "minor");
  assert.equal(minor.unresolvedCount, 1);
  assert.equal(minor.quality?.severity, "minor");
  assert.deepEqual(
    describeLibraryLyricsStatus({
      lyricsCount: 10,
      lyricsSource: LYRICS_SOURCE.FORCED_ALIGN,
      isLowConfidence: minor.hasIssues,
      syncReviewed: false,
      unresolvedIssueCount: minor.unresolvedCount,
      issueSeverity: minor.severity
    }),
    { kind: "minor", label: "?", tooltip: "일부 줄 확인 필요 (미해결 1줄)" }
  );
  assert.deepEqual(
    describeLyricsBadgeState({
      hasTrack: true,
      lyricsCount: 10,
      lyricsSource: LYRICS_SOURCE.FORCED_ALIGN,
      isLowConfidence: true,
      issueSeverity: "minor",
      unresolvedIssueCount: 1
    }),
    { text: "일부 확인 필요 (1줄)", variant: "minor" }
  );
  assert.match(formatLowConfidenceNotice(minor.quality), /1줄 싱크 확인 필요 \(10번 줄\)/);
});

test("lyrics-core edit ops guard unchanged zero-clamp, equal-start ordering, and UTF-16 surrogate pairs", () => {
  // 1. Shifting start=0, end=0 by -0.1 leaves timestamps unchanged -> must NOT mark syncResolved
  const clampedZero = shiftSelectedLyricLines(
    [{ id: "z1", start: 0, end: 0, text: "Zero", confidence: 0 }],
    ["z1"],
    -0.1
  );
  assert.equal(clampedZero.lyrics[0].start, 0);
  assert.equal(clampedZero.lyrics[0].end, 0);
  assert.equal(clampedZero.lyrics[0].syncResolved, undefined);

  // 2. Inserting between two lines with equal start keeps inserted start <= next.start
  const equalInsert = insertLyricLine(
    [
      { id: "a", start: 5.0, end: 5.0, text: "A" },
      { id: "b", start: 5.0, end: 5.0, text: "B" }
    ],
    "a",
    { text: "C" }
  );
  assert.equal(equalInsert.insertedLine.start, 5.0);

  // 3. Auto-splitting emoji text keeps surrogate pairs intact and keeps ABCD midpoint
  const emojiSplit = splitLyricLine([{ id: "e1", start: 1, end: 2, text: "A😀B" }], "e1");
  assert.equal(emojiSplit.ok, true);
  assert.equal(emojiSplit.firstLine.text, "A");
  assert.equal(emojiSplit.secondLine.text, "😀B");

  const asciiSplit = splitLyricLine([{ id: "a1", start: 1, end: 2, text: "ABCD" }], "a1");
  assert.equal(asciiSplit.ok, true);
  assert.equal(asciiSplit.firstLine.text, "AB");
  assert.equal(asciiSplit.secondLine.text, "CD");

  assert.equal(splitLyricLine([{ id: "s1", start: 1, end: 2, text: "😀" }], "s1").ok, false);

  // 4. Splitting a line whose nextLine has equal start does not jump +1.5s past nextLine
  const equalSplit = splitLyricLine(
    [
      { id: "x1", start: 5.0, end: 5.0, text: "hello world" },
      { id: "x2", start: 5.0, end: 5.0, text: "next" }
    ],
    "x1"
  );
  assert.equal(equalSplit.ok, true);
  assert.equal(equalSplit.secondLine.start, 5.0);
});
