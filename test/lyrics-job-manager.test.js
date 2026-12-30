const test = require("node:test");
const assert = require("node:assert/strict");
const {
  LyricsJobManager,
  normalizeDeviceLabel,
  isProgressMessageForJob,
  formatProgressMessage,
  formatAlignFallbackMessage,
  buildOpeningPromptHint,
  resolveAdaptiveBeamSize,
  resolvePersistedPlainLyrics,
  resolveSyncPlan
} = require("../src/renderer/modules/lyrics-job-manager");

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createFakeEl() {
  const classes = new Set();
  return {
    style: {},
    disabled: false,
    textContent: "",
    title: "",
    classList: {
      remove: (name) => classes.delete(name),
      contains: (name) => classes.has(name)
    },
    addEventListener: () => {}
  };
}

function createTestHarness(track = { cacheKey: "k1", title: "Song 1", duration: 180 }) {
  let progressListener = null;
  const elements = {
    "#trackStatus": createFakeEl(),
    "#transcriptionProgress": createFakeEl(),
    "#progressLabel": createFakeEl(),
    "#progressBar": createFakeEl(),
    "#mainTranscriptionProgress": createFakeEl(),
    "#mainProgressLabel": createFakeEl(),
    "#mainProgressBar": createFakeEl()
  };

  const state = {
    track,
    lyrics: [],
    lyricsSource: null,
    embeddedLyricsLines: null,
    plainLyricsSource: null,
    isTranscribing: false,
    isAutoAnalyzing: false,
    alignSuggestedTrackKey: null,
    settings: {
      sttEngine: "whisper",
      model: "base",
      geminiApiKey: "api-key",
      autoAnalyzeMode: "off",
      lrclibPreLookup: true
    },
    lastAlignmentQuality: null,
    lrclibMissedTrackKey: null
  };

  const persisted = [];
  const startCalls = [];
  const alignCalls = [];
  let cancelCount = 0;
  let clearHistoryCount = 0;

  let nextStartHandler = async () => ({ ok: true, lyrics: [] });
  let nextAlignHandler = async () => ({ ok: true, lyrics: [] });

  const api = {
    onTranscriptionProgress: (fn) => {
      progressListener = fn;
    },
    startTranscription: (targetTrack, options) => {
      startCalls.push({ track: targetTrack, options });
      return nextStartHandler(targetTrack, options);
    },
    alignLyrics: (payload) => {
      alignCalls.push(payload);
      return nextAlignHandler(payload);
    },
    cancelTranscription: async () => {
      cancelCount += 1;
    },
    saveCachedLyrics: async (payload) => {
      persisted.push(payload);
    }
  };

  const manager = new LyricsJobManager(
    state,
    { getDuration: () => track.duration || 180, getCurrentTime: () => 0, isPlaying: () => false },
    {
      setOffset: () => {},
      render: () => {},
      updateActive: () => {},
      clearEditHistory: () => {
        clearHistoryCount += 1;
      }
    },
    { open: () => {} },
    {
      persistLyricsImmediately: async (payload) => {
        persisted.push(payload);
      },
      updateAnalyzeButtonState: () => {},
      updateAlignButtonState: () => {},
      updateVocalIsolationChipUI: () => {},
      updateTrackStatusBadge: () => {},
      updateDeleteCacheButtonState: () => {}
    },
    {
      doc: { querySelector: (sel) => elements[sel] || null },
      api
    }
  );

  return {
    state,
    elements,
    persisted,
    startCalls,
    alignCalls,
    getCancelCount: () => cancelCount,
    getClearHistoryCount: () => clearHistoryCount,
    emitProgress: (msg) => progressListener?.(msg),
    setStartHandler: (fn) => { nextStartHandler = fn; },
    setAlignHandler: (fn) => { nextAlignHandler = fn; },
    manager
  };
}

test("pure job helpers normalize devices, filter jobIds, format progress/errors, and resolve beamSize & hints", () => {
  assert.equal(normalizeDeviceLabel("CUDAExecutionProvider"), "GPU");
  assert.equal(normalizeDeviceLabel("DmlExecutionProvider"), "GPU");
  assert.equal(normalizeDeviceLabel("cpu"), "CPU");
  assert.equal(normalizeDeviceLabel(null), "");

  assert.equal(isProgressMessageForJob({ jobId: 2 }, 0), false);
  assert.equal(isProgressMessageForJob({ jobId: 2 }, 2), true);
  assert.equal(isProgressMessageForJob({ jobId: 1 }, 2), false);
  assert.equal(isProgressMessageForJob({ type: "progress", stage: "converting" }, 2), true);

  assert.deepEqual(
    formatProgressMessage({ type: "progress", stage: "isolating_vocals", deviceLabel: "dml", percent: 0.4 }),
    { kind: "progress", label: "보컬 분리 중… [GPU]", percent: 0.4 }
  );
  assert.deepEqual(
    formatProgressMessage({ type: "segment", id: "line_005" }),
    { kind: "progress", label: "가사 수신 중… (line_005)", percent: 0.9 }
  );
  assert.deepEqual(
    formatProgressMessage({ type: "error", message: "boom" }),
    { kind: "error", message: "boom" }
  );

  assert.match(formatAlignFallbackMessage({ errorCode: "gemini_overloaded" }), /503/);
  assert.equal(formatAlignFallbackMessage({ errorMessage: "custom failure" }), "AI 가사 보정 실패: custom failure");

  assert.equal(
    buildOpeningPromptHint(["[Verse 1]", "  First line ", "(chorus)", "Second line", "Third line", "Fourth line", "Fifth"]),
    "First line Second line Third line Fourth line"
  );
  assert.equal(buildOpeningPromptHint([]), null);

  assert.equal(resolveAdaptiveBeamSize({ explicitBeamSize: 5, isAuto: true, autoAnalyzeMode: "align", geminiApiKey: "k" }), 5);
  assert.equal(resolveAdaptiveBeamSize({ isAuto: true, autoAnalyzeMode: "align", geminiApiKey: "k", hasPlainLyrics: false }), 2);
  assert.equal(resolveAdaptiveBeamSize({ isAuto: false, autoAnalyzeMode: "off", geminiApiKey: "", hasPlainLyrics: true }), 2);
  assert.equal(resolveAdaptiveBeamSize({ isAuto: false, autoAnalyzeMode: "off", geminiApiKey: "", hasPlainLyrics: false }), 3);

  assert.deepEqual(
    resolvePersistedPlainLyrics(["a", "b"], "txt_plain", ["x"]),
    { lines: ["a", "b"], source: "txt_plain" }
  );
  assert.deepEqual(
    resolvePersistedPlainLyrics(null, null, ["x", "y"]),
    { lines: ["x", "y"], source: "lrclib_cached" }
  );
  assert.deepEqual(resolvePersistedPlainLyrics(null, null, null), { lines: null, source: null });

  assert.equal(resolveSyncPlan({ settings: { sttEngine: "gemini" } }).mode, "gemini");
  assert.equal(resolveSyncPlan({ settings: { sttEngine: "whisper" }, embeddedLyricsLines: ["a"], skipForcedAlign: true }).mode, "whisper");
  assert.equal(resolveSyncPlan({ settings: { sttEngine: "whisper" }, embeddedLyricsLines: ["a", "b"] }).mode, "forced_align");
  assert.deepEqual(
    resolveSyncPlan({ settings: { sttEngine: "whisper", lrclibPreLookup: false } }),
    { mode: "whisper_or_prelookup", alignLyricsLines: [], plainLyricsSource: null, allowLrclibPreLookup: false }
  );
  assert.equal(
    resolveSyncPlan({ settings: { sttEngine: "whisper", lrclibPreLookup: true } }).allowLrclibPreLookup,
    true
  );
});

test("handleAnalyzeClick completes manual transcription, saves cache, and suggests AI alignment", async () => {
  const h = createTestHarness({ cacheKey: "trk-1", title: "Track 1", duration: 200 });
  const generatedLyrics = [{ id: "line_001", start: 1, end: 4, text: "Hello world" }];
  h.setStartHandler(async () => ({ ok: true, lyrics: generatedLyrics }));

  await h.manager.handleAnalyzeClick({ isAuto: false });

  assert.equal(h.startCalls[0].options.beamSize, 3);
  assert.equal(h.state.lyricsSource, "whisper");
  assert.equal(h.state.alignSuggestedTrackKey, "trk-1");
  assert.equal(h.state.isTranscribing, false);
  assert.equal(h.persisted.length, 1);
  assert.equal(h.persisted[0].metadata.source, "whisper");
  assert.match(h.elements["#trackStatus"].textContent, /AI 전사 완료 \(1줄\)/);
});

test("auto-analyze chains into AI alignment, sets beamSize 2, and preserves lrclib_cached source", async () => {
  const h = createTestHarness({ cacheKey: "trk-auto", title: "Auto Song", duration: 190 });
  h.state.settings.autoAnalyzeMode = "align";
  const whisperLines = [{ id: "line_001", start: 1, end: 3, text: "rough line" }];
  const alignedLines = [{ id: "align_001", start: 1, end: 3, text: "Official Line" }];
  const scrapedLines = ["Official Line", "Line 2", "Line 3"];

  h.setStartHandler(async () => ({ ok: true, lyrics: whisperLines }));
  h.setAlignHandler(async () => ({
    ok: true,
    source: "gemini",
    lyricsSource: "lrclib",
    lyrics: alignedLines,
    officialLyricsLines: scrapedLines
  }));

  await h.manager.handleAnalyzeClick({ isAuto: true, expectedTrackKey: "trk-auto" });

  assert.equal(h.startCalls[0].options.beamSize, 2);
  assert.equal(h.alignCalls.length, 1);
  assert.equal(h.state.lyricsSource, "gemini_align");
  assert.deepEqual(h.state.embeddedLyricsLines, scrapedLines);
  assert.equal(h.state.plainLyricsSource, "lrclib_cached");
  assert.equal(h.persisted.length, 2);
  assert.equal(h.persisted[1].plainLyricsSource, "lrclib_cached");
  assert.match(h.elements["#trackStatus"].textContent, /온라인 공식 가사 기준/);
});

test("alignment fallback preserves whisper lyrics, suggests retry, and caches newly scraped plain lyrics", async () => {
  const h = createTestHarness({ cacheKey: "trk-fb", title: "Fallback Song", duration: 160 });
  h.state.lyrics = [{ id: "line_001", start: 1, end: 4, text: "whisper text" }];
  h.setAlignHandler(async () => ({
    ok: true,
    source: "whisper",
    warning: "fallback_to_whisper",
    failureStage: "gemini",
    errorCode: "gemini_overloaded",
    lyrics: [{ id: "line_001", start: 1, end: 4, text: "whisper text" }],
    officialLyricsLines: ["Official 1", "Official 2"]
  }));

  await h.manager.handleAlignClick();

  assert.equal(h.state.lyricsSource, "whisper");
  assert.equal(h.state.alignSuggestedTrackKey, "trk-fb");
  assert.equal(h.state.plainLyricsSource, "lrclib_cached");
  assert.match(h.elements["#trackStatus"].textContent, /503/);
  assert.equal(h.persisted.length, 1);
  assert.equal(h.persisted[0].plainLyricsSource, "lrclib_cached");
});

test("switching track mid-job saves stale result safely to original track without polluting new track or job", async () => {
  const trackA = { cacheKey: "track-a", title: "Song A", duration: 150 };
  const trackB = { cacheKey: "track-b", title: "Song B", duration: 210 };
  const h = createTestHarness(trackA);
  const deferredA = createDeferred();
  const deferredB = createDeferred();

  let callIdx = 0;
  h.setStartHandler(() => (callIdx++ === 0 ? deferredA.promise : deferredB.promise));

  // Start Job 1 on track A
  const jobA = h.manager.handleAnalyzeClick({ isAuto: false });
  const jobIdA = h.manager.activeJobId;

  // Cancel & switch to track B, start Job 2
  await h.manager.cancelActiveJob({ silent: true });
  h.state.track = trackB;
  const jobB = h.manager.handleAnalyzeClick({ isAuto: false });
  const jobIdB = h.manager.activeJobId;
  assert.notEqual(jobIdA, jobIdB);

  // Stale progress/error for jobIdA is ignored
  h.emitProgress({ type: "error", jobId: jobIdA, message: "stale A error" });
  assert.equal(h.elements["#trackStatus"].textContent, "공식 가사 확인 및 싱크 생성 중…");

  // Stale completion for Track A saves to Track A cache, does NOT overwrite active Track B UI/job
  deferredA.resolve({
    ok: true,
    lyrics: [{ id: "line_001", start: 1, end: 3, text: "Track A lyrics" }]
  });
  await jobA;

  assert.equal(h.manager.activeJobId, jobIdB);
  assert.equal(h.state.isTranscribing, true);
  assert.equal(h.state.lyrics.length, 0);
  assert.equal(h.persisted.length, 1);
  assert.equal(h.persisted[0].track.cacheKey, "track-a");

  // Complete Job 2 on Track B
  deferredB.resolve({
    ok: true,
    lyrics: [{ id: "line_001", start: 2, end: 5, text: "Track B lyrics" }]
  });
  await jobB;

  assert.equal(h.manager.activeJobId, null);
  assert.equal(h.state.lyrics[0].text, "Track B lyrics");
  assert.equal(h.persisted.length, 2);
  assert.equal(h.persisted[1].track.cacheKey, "track-b");
});

test("handleAnalyzeClick uses forced alignment when plain lyrics exist and skips Gemini alignment", async () => {
  const h = createTestHarness({ cacheKey: "trk-fa", title: "Forced Align Song", duration: 180 });
  h.state.embeddedLyricsLines = ["First plain line", "Second plain line"];
  h.state.plainLyricsSource = "embedded_plain";
  h.state.settings.autoAnalyzeMode = "align";
  h.state.settings.geminiApiKey = "dummy-key";

  const forcedLyrics = [
    { id: "align_001", start: 12.1, end: 15.2, text: "First plain line" },
    { id: "align_002", start: 15.4, end: 19.0, text: "Second plain line" },
  ];
  h.setStartHandler(async () => ({ ok: true, lyrics: forcedLyrics }));

  await h.manager.handleAnalyzeClick({ isAuto: true, expectedTrackKey: "trk-fa" });

  assert.deepEqual(h.startCalls[0].options.alignLyricsLines, ["First plain line", "Second plain line"]);
  assert.equal(h.alignCalls.length, 0);
  assert.equal(h.state.lyricsSource, "forced_align");
  assert.equal(h.state.alignSuggestedTrackKey, null);
  assert.equal(h.persisted.length, 1);
  assert.equal(h.persisted[0].metadata.source, "forced_align");
  assert.match(h.elements["#trackStatus"].textContent, /가사 싱크 완료 \(2줄 · 내장 가사 기준\)/);
});

test("forced alignment background completion after track switch saves forced_align cache without overwriting active UI", async () => {
  const trackA = { cacheKey: "fa-a", title: "Forced Track A", duration: 180 };
  const trackB = { cacheKey: "fa-b", title: "Track B", duration: 200 };
  const h = createTestHarness(trackA);
  h.state.embeddedLyricsLines = ["Line 1", "Line 2"];
  h.state.plainLyricsSource = "txt_plain";

  const deferredA = createDeferred();
  h.setStartHandler(() => deferredA.promise);

  const jobA = h.manager.handleAnalyzeClick({ isAuto: false });
  assert.equal(h.state.isTranscribing, true);

  // Simulate track switch to Track B (active job state cleared while backend promise settles later)
  await h.manager.cancelActiveJob({ silent: true });
  h.state.track = trackB;
  h.state.lyrics = [];
  h.state.lyricsSource = null;

  deferredA.resolve({
    ok: true,
    lyrics: [
      { id: "align_001", start: 5.0, end: 8.0, text: "Line 1" },
      { id: "align_002", start: 9.0, end: 12.0, text: "Line 2" }
    ]
  });
  await jobA;

  assert.equal(h.state.track.cacheKey, "fa-b");
  assert.equal(h.state.lyrics.length, 0);
  assert.equal(h.state.lyricsSource, null);
  assert.equal(h.persisted.length, 1);
  assert.equal(h.persisted[0].track.cacheKey, "fa-a");
  assert.equal(h.persisted[0].metadata.source, "forced_align");
  assert.equal(h.persisted[0].plainLyricsSource, "txt_plain");
});

test("forced alignment cancelled mid-flight exits cleanly without persisting lyrics", async () => {
  const h = createTestHarness({ cacheKey: "fa-cancel", title: "Cancel Track", duration: 180 });
  h.state.embeddedLyricsLines = ["Alpha", "Beta"];
  h.state.plainLyricsSource = "embedded_plain";

  const deferred = createDeferred();
  h.setStartHandler(() => deferred.promise);

  const job = h.manager.handleAnalyzeClick({ isAuto: false });
  await h.manager.cancelActiveJob({ silent: false });
  deferred.resolve({ cancelled: true, ok: false });
  await job;

  assert.equal(h.state.isTranscribing, false);
  assert.equal(h.state.lyrics.length, 0);
  assert.equal(h.state.lyricsSource, null);
  assert.equal(h.persisted.length, 0);
  assert.equal(h.elements["#trackStatus"].textContent, "작업이 취소되었습니다.");
});

test("LRCLIB pre-lookup forced_align hit caches lrclib_cached plain lyrics, warns on low confidence, and skips Gemini align", async () => {
  const h = createTestHarness({ cacheKey: "trk-pre", title: "Pre Lookup Song", duration: 190 });
  h.state.settings.autoAnalyzeMode = "align";
  const forcedLines = [
    { id: "align_001", start: 5, end: 8, text: "Line 1", confidence: 0.7 },
    { id: "align_002", start: 9, end: 12, text: "Line 2", confidence: 0.0 },
    { id: "align_003", start: 13, end: 16, text: "Line 3", confidence: 0.0 },
    { id: "align_004", start: 17, end: 20, text: "Line 4", confidence: 0.8 }
  ];

  h.setStartHandler(async () => ({
    ok: true,
    source: "forced_align",
    officialLyricsLines: ["Line 1", "Line 2", "Line 3", "Line 4"],
    plainLyricsSource: "lrclib_cached",
    lyrics: forcedLines
  }));

  await h.manager.handleAnalyzeClick({ isAuto: true, expectedTrackKey: "trk-pre" });

  assert.equal(h.startCalls[0].options.lrclibPreLookup, true);
  assert.equal(h.alignCalls.length, 0);
  assert.equal(h.state.lyricsSource, "forced_align");
  assert.equal(h.state.plainLyricsSource, "lrclib_cached");
  assert.deepEqual(h.state.embeddedLyricsLines, ["Line 1", "Line 2", "Line 3", "Line 4"]);
  assert.equal(h.state.lastAlignmentQuality.isLowConfidence, true);
  assert.match(h.elements["#trackStatus"].textContent, /정확도 확인 필요/);
  assert.equal(h.elements["#trackStatus"].title, h.elements["#trackStatus"].textContent);
  assert.equal(h.persisted[0].plainLyricsSource, "lrclib_cached");
});

test("skipForcedAlign bypasses saved plain lyrics for normal Whisper STT, and lrclibMissed flag updates state", async () => {
  const h = createTestHarness({ cacheKey: "trk-miss", title: "Miss Song", duration: 180 });
  h.setStartHandler(async () => ({
    ok: true,
    source: "whisper",
    lrclibMissed: true,
    lyrics: [{ id: "line_001", start: 1, end: 3, text: "Heard lyrics" }]
  }));

  await h.manager.handleAnalyzeClick({ isAuto: false });
  assert.equal(h.state.lrclibMissedTrackKey, "trk-miss");
  assert.equal(h.state.lyricsSource, "whisper");

  // Switch to Whisper directly via skipForcedAlign even when embedded plain lyrics exist
  h.state.embeddedLyricsLines = ["Mismatched Line 1", "Mismatched Line 2"];
  h.state.plainLyricsSource = "user_plain";
  h.state.settings.autoAnalyzeMode = "align";
  h.setStartHandler(async () => ({
    ok: true,
    source: "whisper",
    lrclibMissed: false,
    lyrics: [{ id: "line_001", start: 1, end: 4, text: "Direct Whisper" }]
  }));

  await h.manager.handleAnalyzeClick({ skipForcedAlign: true });
  assert.equal(h.startCalls[1].options.skipForcedAlign, true);
  assert.equal(h.startCalls[1].options.lrclibPreLookup, false);
  assert.equal(h.startCalls[1].options.alignLyricsLines, undefined);
  assert.equal(h.alignCalls.length, 0);
  assert.equal(h.state.lyricsSource, "whisper");
  assert.equal(h.state.lrclibMissedTrackKey, null);
  assert.match(h.elements["#trackStatus"].textContent, /AI 전사 완료/);
});

test("skipForcedAlign suggests AI align when geminiApiKey is set and auto-chains when autoAlignAfterFallback is true", async () => {
  const h = createTestHarness({ cacheKey: "trk-chain", title: "Chain Song", duration: 180 });
  h.state.embeddedLyricsLines = ["Official 1", "Official 2"];
  h.state.plainLyricsSource = "lrclib_cached";
  h.state.settings.geminiApiKey = "gemini-key";

  h.setStartHandler(async () => ({
    ok: true,
    source: "whisper",
    lrclibMissed: false,
    lyrics: [
      { id: "line_001", start: 1, end: 3, text: "Heard 1" },
      { id: "line_002", start: 4, end: 6, text: "Heard 2" }
    ]
  }));

  await h.manager.handleAnalyzeClick({ isAuto: false, skipForcedAlign: true });
  assert.equal(h.alignCalls.length, 0);
  assert.equal(h.state.lyricsSource, "whisper");
  assert.equal(h.state.alignSuggestedTrackKey, "trk-chain");
  assert.match(h.elements["#trackStatus"].textContent, /AI 가사 보정/);

  h.setAlignHandler(async () => ({
    ok: true,
    lyricsSource: "embedded",
    lyrics: [
      { id: "line_001", start: 1.1, end: 3.1, text: "Official 1" },
      { id: "line_002", start: 4.1, end: 6.1, text: "Official 2" }
    ]
  }));

  await h.manager.handleAnalyzeClick({
    isAuto: false,
    skipForcedAlign: true,
    autoAlignAfterFallback: true
  });
  assert.equal(h.alignCalls.length, 1);
  assert.equal(h.state.lyricsSource, "gemini_align");
  assert.equal(h.state.alignSuggestedTrackKey, null);
  assert.match(h.elements["#trackStatus"].textContent, /AI 가사 보정 완료/);
});

test("runDevBatchForcedAlign processes tracks sequentially, protects editMode, aggregates outcomes, and supports cancel", async () => {
  const h = createTestHarness({ cacheKey: "t1", path: "/m/1.mp3", title: "Song 1", duration: 180 });
  const tracks = [
    { cacheKey: "t1", path: "/m/1.mp3", title: "Song 1", duration: 180 },
    { cacheKey: "t2", path: "/m/2.mp3", title: "Song 2", duration: 180 },
    { cacheKey: "t3", path: "/m/3.mp3", title: "Song 3", duration: 180 },
    { cacheKey: "t4", path: "/m/4.mp3", title: "Song 4", duration: 180 }
  ];
  const cacheMap = {
    t1: { embeddedPlainLyrics: ["a", "b"], plainLyricsSource: "embedded_plain" },
    t2: { lyrics: [{ text: "whisper only" }], metadata: { source: "whisper" } },
    t3: { embeddedPlainLyrics: ["c", "d"], plainLyricsSource: "lrclib_cached" },
    t4: { embeddedPlainLyrics: ["e", "f"], plainLyricsSource: "embedded_plain" }
  };
  h.manager.api.loadCachedLyrics = async (trk) => cacheMap[trk.cacheKey] || null;

  const startedKeys = [];
  h.setStartHandler(async (trk, opts) => {
    startedKeys.push(trk.cacheKey);
    assert.equal(opts.forcedAlignOnly, true);
    if (trk.cacheKey === "t1") {
      return {
        ok: true,
        source: "forced_align",
        lyrics: [
          { id: "align_001", start: 1, end: 2, text: "a", confidence: 0.9 },
          { id: "align_002", start: 3, end: 4, text: "b", confidence: 0.85 }
        ]
      };
    }
    if (trk.cacheKey === "t2") {
      return { ok: false, skipped: true, reason: "no_plain_lyrics" };
    }
    if (trk.cacheKey === "t3") {
      return {
        ok: true,
        source: "forced_align",
        lyrics: [
          { id: "align_001", start: 1, end: 2, text: "c", confidence: 0 },
          { id: "align_002", start: 3, end: 4, text: "d", confidence: 0 }
        ]
      };
    }
    return { ok: false, error: "boom" };
  });

  // editMode true protects active track state AND disk cache from being overwritten
  h.state.editMode = true;
  h.state.lyrics = [{ id: "keep", start: 0, end: 1, text: "Editing line" }];
  const summaryEdit = await h.manager.runDevBatchForcedAlign(tracks);
  assert.deepEqual(startedKeys, ["t2", "t3", "t4"]);
  assert.equal(summaryEdit.synced, 0);
  assert.equal(summaryEdit.skipped, 2);
  assert.equal(summaryEdit.rows[0].reason, "editing_active_track");
  assert.equal(summaryEdit.rows[1].reason, "no_plain_lyrics");
  assert.equal(summaryEdit.lowConfidence, 1);
  assert.equal(summaryEdit.failed, 1);
  assert.equal(summaryEdit.cancelled, false);
  assert.equal(h.state.lyrics[0].id, "keep");
  assert.equal(h.persisted.length, 1);
  assert.equal(h.persisted[0].track.cacheKey, "t3");
  assert.equal(h.persisted[0].metadata.source, "forced_align");

  // editMode false updates active track state
  h.state.editMode = false;
  await h.manager.runDevBatchForcedAlign([tracks[0]]);
  assert.equal(h.state.lyricsSource, "forced_align");
  assert.equal(h.state.lyrics[0].id, "align_001");

  // Cancellation stops before starting next track
  const gate = createDeferred();
  const startedT1 = createDeferred();
  const cancelKeys = [];
  h.setStartHandler(async (trk) => {
    cancelKeys.push(trk.cacheKey);
    if (trk.cacheKey === "t1") {
      startedT1.resolve();
      await gate.promise;
      return { ok: false, cancelled: true };
    }
    return { ok: true, source: "forced_align", lyrics: [{ id: "align_001", start: 1, end: 2, text: "x", confidence: 0.9 }] };
  });

  const batchPromise = h.manager.runDevBatchForcedAlign(tracks);
  await startedT1.promise;
  await h.manager.cancelDevBatchForcedAlign();
  gate.resolve();
  const cancelledSummary = await batchPromise;
  assert.equal(cancelledSummary.cancelled, true);
  assert.deepEqual(cancelKeys, ["t1"]);
  assert.equal(h.manager.devBatchActive, false);
});

test("runDevBatchForcedAlign isolates jobId from cancelActiveJob, routes progress to callback, and guards races", async () => {
  const track1 = { cacheKey: "t1", path: "/m/1.mp3", title: "Song 1", duration: 180 };
  const track2 = { cacheKey: "t2", path: "/m/2.mp3", title: "Song 2", duration: 180 };
  const h = createTestHarness(track1);
  h.manager.api.loadCachedLyrics = async () => ({
    embeddedPlainLyrics: ["a", "b"],
    plainLyricsSource: "embedded_plain"
  });

  // 1) Track switch (cancelActiveJob) must not cancel batch worker; progress must not pollute main bar
  const t1Gate = createDeferred();
  const t1Started = createDeferred();
  const progressEvents = [];
  h.setStartHandler(async (trk) => {
    if (trk.cacheKey === "t1") {
      t1Started.resolve();
      await t1Gate.promise;
    }
    return {
      ok: true,
      source: "forced_align",
      lyrics: [
        { id: "align_001", start: 1, end: 2, text: "a", confidence: 0.9 },
        { id: "align_002", start: 3, end: 4, text: "b", confidence: 0.9 }
      ]
    };
  });

  const p1 = h.manager.runDevBatchForcedAlign([track1, track2], {
    onTrackProgress: (evt) => progressEvents.push(evt)
  });
  await t1Started.promise;

  const batchJobId = h.manager.devBatchJobId;
  assert.ok(batchJobId);
  assert.equal(h.manager.activeJobId, null);

  // Simulate track switch canceling single job
  const cancelBefore = h.getCancelCount();
  await h.manager.cancelActiveJob({ silent: true });
  assert.equal(h.getCancelCount(), cancelBefore);

  // Progress event for batch job routes to callback and does not open main progress bar
  h.emitProgress({ type: "progress", stage: "aligning", percent: 0.5, jobId: batchJobId });
  assert.equal(progressEvents.length, 1);
  assert.equal(progressEvents[0].action.percent, 0.5);
  assert.equal(h.elements["#mainTranscriptionProgress"].style.display, "none");

  // handleAlignClick is blocked while devBatchActive is true
  await h.manager.handleAlignClick();
  assert.equal(h.alignCalls.length, 0);

  t1Gate.resolve();
  const summary1 = await p1;
  assert.equal(summary1.cancelled, false);
  assert.equal(summary1.synced, 2);

  // 2) Double-click race while cancelling a prior single job returns null for second call
  const cancelGate = createDeferred();
  const origCancel = h.manager.api.cancelTranscription;
  h.manager.api.cancelTranscription = () => cancelGate.promise;
  h.manager.activeJobId = 999;
  h.state.isTranscribing = true;

  const firstRun = h.manager.runDevBatchForcedAlign([track1]);
  const secondRun = await h.manager.runDevBatchForcedAlign([track1]);
  assert.equal(secondRun, null);
  assert.equal(h.manager.devBatchActive, true);
  cancelGate.resolve();
  await firstRun;
  h.manager.api.cancelTranscription = origCancel;
  assert.equal(h.manager.devBatchActive, false);

  // 3) Entering editMode while startTranscription is in flight skips persisting & overwriting active track
  h.persisted.length = 0;
  h.state.track = track1;
  h.state.editMode = false;
  h.state.lyrics = [{ id: "edit_keep", start: 0, end: 1, text: "Unsaved edit" }];
  const midEditGate = createDeferred();
  const midEditStarted = createDeferred();
  h.setStartHandler(async () => {
    midEditStarted.resolve();
    await midEditGate.promise;
    return {
      ok: true,
      source: "forced_align",
      lyrics: [{ id: "align_new", start: 1, end: 2, text: "New line", confidence: 0.9 }]
    };
  });
  const midEditRun = h.manager.runDevBatchForcedAlign([track1]);
  await midEditStarted.promise;
  h.state.editMode = true;
  midEditGate.resolve();
  const midEditSummary = await midEditRun;
  assert.equal(midEditSummary.skipped, 1);
  assert.equal(midEditSummary.rows[0].reason, "editing_active_track");
  assert.equal(h.persisted.length, 0);
  assert.equal(h.state.lyrics[0].id, "edit_keep");

  // 4) track.cacheKey === undefined with state.track === null must not pollute state.lyrics
  h.state.track = null;
  h.state.editMode = false;
  h.state.lyrics = [];
  h.setStartHandler(async () => ({
    ok: true,
    source: "forced_align",
    lyrics: [{ id: "align_u", start: 1, end: 2, text: "Should not apply", confidence: 0.9 }]
  }));
  await h.manager.runDevBatchForcedAlign([{ path: "/m/nokey.mp3", title: "No Key" }]);
  assert.equal(h.state.lyrics.length, 0);
});

test("handleAnalyzeClick clears isTranscribing on IPC reject, omits apiKey for local mode, and guards post-persist switch", async () => {
  const trackA = { cacheKey: "rej-a", title: "Song A", duration: 180 };
  const trackB = { cacheKey: "rej-b", title: "Song B", duration: 180 };
  const h = createTestHarness(trackA);
  h.state.settings.sttEngine = "whisper";
  h.state.settings.geminiApiKey = "secret-key";

  // 1) startTranscription rejects -> isTranscribing resets cleanly and apiKey omitted for local mode
  h.setStartHandler(async (_trk, opts) => {
    assert.equal("geminiApiKey" in opts, false);
    throw new Error("worker_crashed");
  });
  await h.manager.handleAnalyzeClick({ isAuto: false });
  assert.equal(h.state.isTranscribing, false);
  assert.equal(h.manager.activeJobId, null);
  assert.match(h.elements["#trackStatus"].textContent, /worker_crashed/);

  // 2) Track switch during persistLyricsImmediately does not overwrite switched track status
  const persistGate = createDeferred();
  const persistStarted = createDeferred();
  h.manager.callbacks.persistLyricsImmediately = async () => {
    persistStarted.resolve();
    await persistGate.promise;
  };
  h.setStartHandler(async () => ({
    ok: true,
    source: "whisper",
    lyrics: [{ id: "line_001", start: 1, end: 2, text: "A line" }]
  }));
  const runPromise = h.manager.handleAnalyzeClick({ isAuto: false });
  await persistStarted.promise;
  h.state.track = trackB;
  h.elements["#trackStatus"].textContent = "Track B status";
  persistGate.resolve();
  await runPromise;
  assert.equal(h.elements["#trackStatus"].textContent, "Track B status");
});

test("runDevBatchForcedAlign protects completed manual edits and counts cache save failures as failed", async () => {
  const track1 = { cacheKey: "t-edit", path: "/m/edit.mp3", title: "Edit Song", duration: 180 };
  const h = createTestHarness(track1);
  h.manager.api.loadCachedLyrics = async () => ({
    embeddedPlainLyrics: ["a"],
    plainLyricsSource: "embedded_plain"
  });

  // 1) Manual edit saved & exited while batch job is in flight must not be overwritten
  const editGate = createDeferred();
  const editStarted = createDeferred();
  h.state.lyrics = [{ id: "orig", start: 0, end: 1, text: "Original" }];
  h.setStartHandler(async () => {
    editStarted.resolve();
    await editGate.promise;
    return {
      ok: true,
      source: "forced_align",
      lyrics: [{ id: "stale_batch", start: 1, end: 2, text: "Stale batch", confidence: 0.9 }]
    };
  });
  const editRun = h.manager.runDevBatchForcedAlign([track1]);
  await editStarted.promise;
  h.state.lyrics = [{ id: "manual", start: 0.5, end: 1.5, text: "Manual edit" }];
  h.state.editMode = false;
  h.manager.markTrackEdited(track1.cacheKey);
  editGate.resolve();
  const editSummary = await editRun;
  assert.equal(editSummary.skipped, 1);
  assert.equal(editSummary.synced, 0);
  assert.equal(editSummary.rows[0].reason, "manual_edit_protected");
  assert.equal(h.persisted.length, 0);
  assert.equal(h.state.lyrics[0].id, "manual");

  // 2) Cache save failure (EACCES) must be counted as failed and must not update active state
  h.manager.callbacks.persistLyricsImmediately = async () => {
    throw Object.assign(new Error("EACCES"), { code: "EACCES" });
  };
  h.setStartHandler(async () => ({
    ok: true,
    source: "forced_align",
    lyrics: [{ id: "align_fail_save", start: 1, end: 2, text: "Unsaved", confidence: 0.9 }]
  }));
  const saveFailSummary = await h.manager.runDevBatchForcedAlign([track1]);
  assert.equal(saveFailSummary.synced, 0);
  assert.equal(saveFailSummary.failed, 1);
  assert.equal(saveFailSummary.rows[0].reason, "cache_save_failed");
  assert.equal(h.state.lyrics[0].id, "manual");
});

test("handleAnalyzeClick restores previous quality and reviewed state on cancel or failure", async () => {
  const track = { cacheKey: "q-restore", title: "Quality Song", duration: 180 };
  const h = createTestHarness(track);
  const existingQuality = { isLowConfidence: true, reason: "unaligned_tail" };
  h.state.lyrics = [{ id: "old_1", start: 1, end: 2, text: "Existing" }];
  h.state.lyricsSource = "forced_align";
  h.state.lastAlignmentQuality = existingQuality;
  h.state.syncReviewed = false;
  h.state.alignmentNoticeDismissedTrackKey = "q-restore";

  // Failure path restores quality metadata
  h.setStartHandler(async () => ({ ok: false, error: "align_failed" }));
  await h.manager.handleAnalyzeClick({ isAuto: false });
  assert.deepEqual(h.state.lastAlignmentQuality, existingQuality);
  assert.equal(h.state.syncReviewed, false);
  assert.equal(h.state.alignmentNoticeDismissedTrackKey, "q-restore");

  // Cancel path restores quality metadata
  const cancelGate = createDeferred();
  const started = createDeferred();
  h.setStartHandler(async () => {
    started.resolve();
    await cancelGate.promise;
    return { ok: false, cancelled: true };
  });
  const run = h.manager.handleAnalyzeClick({ isAuto: false });
  await started.promise;
  await h.manager.cancelActiveJob({ silent: true });
  cancelGate.resolve();
  await run;
  assert.deepEqual(h.state.lastAlignmentQuality, existingQuality);
  assert.equal(h.state.syncReviewed, false);
  assert.equal(h.state.alignmentNoticeDismissedTrackKey, "q-restore");
});

test("forced_align completion flags single zero-confidence line immediately via summarizeForcedAlignmentIssues", async () => {
  const h = createTestHarness({ cacheKey: "trk-single-zero", title: "Single Zero", duration: 180 });
  const lyrics = Array.from({ length: 10 }, (_, idx) => ({
    id: `align_${idx + 1}`,
    start: idx * 10 + 1,
    end: idx * 10 + 5,
    text: `Line ${idx + 1}`,
    confidence: idx === 9 ? 0 : 0.9
  }));
  h.setStartHandler(async () => ({
    ok: true,
    source: "forced_align",
    alignmentQuality: { isLowConfidence: false, reason: null },
    lyrics
  }));

  await h.manager.handleAnalyzeClick({ isAuto: false });
  assert.equal(h.state.lastAlignmentQuality?.isLowConfidence, true);
  assert.equal(h.state.lastAlignmentQuality?.severity, "minor");
  assert.equal(h.state.lastAlignmentQuality?.unresolvedIssueCount, 1);
  assert.match(h.elements["#trackStatus"].textContent, /1줄 확인 권장/);
});

test("clearEditHistory runs on successful analyze/align and stays untouched on failure or cancel", async () => {
  const h = createTestHarness({ cacheKey: "trk-history", title: "History Song", duration: 180 });
  h.state.lyrics = [{ id: "old_1", start: 1, end: 2, text: "Old" }];
  h.state.embeddedLyricsLines = ["New 1"];
  h.state.plainLyricsSource = "user_plain";

  // Failure -> history preserved
  h.setStartHandler(async () => ({ ok: false, error: "boom" }));
  await h.manager.handleAnalyzeClick({ isAuto: false });
  assert.equal(h.getClearHistoryCount(), 0);

  // Cancel -> history preserved
  const gate = createDeferred();
  h.setStartHandler(async () => gate.promise);
  const run = h.manager.handleAnalyzeClick({ isAuto: false });
  await h.manager.cancelActiveJob({ silent: true });
  gate.resolve({ ok: false, cancelled: true });
  await run;
  assert.equal(h.getClearHistoryCount(), 0);

  // Analysis success -> history cleared
  h.setStartHandler(async () => ({
    ok: true,
    source: "forced_align",
    lyrics: [{ id: "n1", start: 1, end: 3, text: "New 1", confidence: 0.9 }]
  }));
  await h.manager.handleAnalyzeClick({ isAuto: false });
  assert.equal(h.getClearHistoryCount(), 1);

  // Gemini align success -> history cleared again
  h.setAlignHandler(async () => ({
    ok: true,
    lyricsSource: "embedded",
    lyrics: [{ id: "g1", start: 1.1, end: 3.1, text: "Aligned 1" }]
  }));
  await h.manager.handleAlignClick();
  assert.equal(h.getClearHistoryCount(), 2);
});
