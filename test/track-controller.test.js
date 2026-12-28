const test = require("node:test");
const assert = require("node:assert/strict");
const {
  TrackController,
  buildLyricsSaveSnapshot,
  computeNextTrackIndex,
  applyNavigationHistory,
  computePrevTrackNavigation
} = require("../src/renderer/modules/track-controller");
const { syncShuffleQueue } = require("../src/shared/lyrics-core");

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test("buildLyricsSaveSnapshot clones state fields and returns null when track/lyrics are missing", () => {
  const track = { cacheKey: "k1", title: "Song A" };
  const lyrics = [{ id: "l1", start: 1, end: 3, text: "hello" }];
  const state = {
    track,
    lyrics,
    syncOffset: 0.4,
    embeddedLyricsLines: ["hello"],
    plainLyricsSource: "txt_plain"
  };

  assert.equal(buildLyricsSaveSnapshot({ track: null, lyrics }), null);
  assert.equal(buildLyricsSaveSnapshot({ track, lyrics: [] }), null);

  const snap = buildLyricsSaveSnapshot(state);
  assert.deepEqual(snap, {
    track: { cacheKey: "k1", title: "Song A" },
    lyrics: [{ id: "l1", start: 1, end: 3, text: "hello" }],
    syncOffset: 0.4,
    embeddedPlainLyrics: ["hello"],
    plainLyricsSource: "txt_plain",
    syncReviewed: false,
    metadata: { source: "local" }
  });
  const forcedSnap = buildLyricsSaveSnapshot({
    ...state,
    lyricsSource: "forced_align",
    syncReviewed: true
  });
  assert.equal(forcedSnap.metadata.source, "forced_align");
  assert.equal(forcedSnap.syncReviewed, true);
  // Mutating originals does not affect snapshot
  track.title = "Mutated";
  lyrics[0].text = "Mutated";
  state.embeddedLyricsLines.push("extra");
  assert.equal(snap.track.title, "Song A");
  assert.equal(snap.lyrics[0].text, "hello");
  assert.deepEqual(snap.embeddedPlainLyrics, ["hello"]);
});

test("computeNextTrackIndex and navigation history honor forwardHistory, shuffle deck, and wrap-around", () => {
  const tracks = [{ id: "a" }, { id: "b" }, { id: "c" }];
  const state = {
    playlist: tracks,
    currentIndex: 0,
    track: tracks[0],
    shuffle: false,
    shuffleQueue: [],
    history: [],
    forwardHistory: [2]
  };

  // forwardHistory takes precedence over sequential index
  assert.equal(computeNextTrackIndex(state, syncShuffleQueue).nextIndex, 2);

  // applyNavigationHistory consumes forwardHistory when moving "next" to matching index
  applyNavigationHistory(state, 2, "next");
  assert.deepEqual(state.history, [0]);
  assert.deepEqual(state.forwardHistory, []);

  // Going prev records forwardHistory and pops history
  state.currentIndex = 2;
  assert.equal(computePrevTrackNavigation(state), 0);
  assert.deepEqual(state.forwardHistory, [2]);

  // Wrap-around when forwardHistory empty and shuffle off
  const seqState = { playlist: tracks, currentIndex: 2, track: tracks[2], shuffle: false, shuffleQueue: [], forwardHistory: [] };
  assert.equal(computeNextTrackIndex(seqState, syncShuffleQueue).nextIndex, 0);

  // Shuffle synchronizes deck avoiding current track
  const shufState = { playlist: tracks, currentIndex: 0, track: tracks[0], shuffle: true, shuffleQueue: [], forwardHistory: [] };
  const shufRes = computeNextTrackIndex(shufState, (pl, cur) => syncShuffleQueue(pl, cur, [], () => 0.1));
  assert.notEqual(shufRes.nextIndex, 0);
  assert.ok(shufRes.shuffleQueue.length === 2);
});

test("TrackController manages per-track debounced saves, immediate overrides, and flush", () => {
  const saved = [];
  let nextTimerId = 1;
  const scheduled = new Map();
  const fakeTimers = {
    setTimeout: (fn) => {
      const id = nextTimerId++;
      scheduled.set(id, fn);
      return id;
    },
    clearTimeout: (id) => {
      scheduled.delete(id);
    }
  };

  const trackA = { cacheKey: "track-a", title: "A" };
  const trackB = { cacheKey: "track-b", title: "B" };
  const state = {
    track: trackA,
    lyrics: [{ id: "1", start: 0, end: 2, text: "A1" }],
    syncOffset: 0,
    embeddedLyricsLines: null,
    plainLyricsSource: null
  };

  const controller = new TrackController({
    state,
    api: {
      saveCachedLyrics: async (payload) => {
        saved.push(payload.track.cacheKey + ":" + payload.syncOffset);
      }
    },
    timers: fakeTimers
  });

  controller.persistLyricsSoon();
  state.syncOffset = 0.5;
  controller.persistLyricsSoon(); // replaces pending timer for track-a
  assert.equal(controller.saveTimers.size, 1);
  assert.equal(scheduled.size, 1);

  // Switch to track-b and schedule a debounced save, then immediately override track-a
  state.track = trackB;
  state.lyrics = [{ id: "2", start: 0, end: 2, text: "B1" }];
  state.syncOffset = -0.3;
  controller.persistLyricsSoon();
  assert.equal(controller.saveTimers.size, 2);

  controller.persistLyricsImmediately({
    track: trackA,
    lyrics: [{ id: "1", start: 0, end: 2, text: "A1" }],
    syncOffset: 1.0
  });
  assert.deepEqual(saved, ["track-a:1"]);
  assert.equal(controller.saveTimers.has("track-a"), false);
  assert.equal(controller.saveTimers.has("track-b"), true);

  // Flush remaining pending save
  controller.flushPendingLyricsSaves();
  assert.deepEqual(saved, ["track-a:1", "track-b:-0.3"]);
  assert.equal(controller.saveTimers.size, 0);
});

test("TrackController.selectPlaylistItem discards stale slow cache response after track switch", async () => {
  const trackA = { cacheKey: "a", title: "Song A", path: "/a.mp3" };
  const trackB = { cacheKey: "b", title: "Song B", path: "/b.mp3" };
  const deferredA = createDeferred();
  const deferredB = createDeferred();

  const state = {
    playlist: [trackA, trackB],
    currentIndex: -1,
    track: null,
    lyrics: [],
    lyricsSource: null,
    embeddedLyricsLines: null,
    plainLyricsSource: null,
    syncOffset: 0,
    activeLineId: null,
    alignSuggestedTrackKey: null,
    shuffle: false,
    shuffleQueue: [],
    history: [],
    forwardHistory: [],
    isTranscribing: false,
    settings: { autoAnalyzeMode: "off", geminiApiKey: "" }
  };

  const offsets = [];
  const statuses = [];
  const controller = new TrackController({
    state,
    player: { loadTrack: () => {}, getCurrentTime: () => 0, isPlaying: () => false },
    playlist: { saveCache: () => {}, render: () => {} },
    lyricsViewer: {
      setOffset: (o) => offsets.push(o),
      render: () => {},
      updateActive: () => {}
    },
    lyricsJobManager: { cancelActiveJob: async () => {} },
    embedManager: { updateHighlight: () => {} },
    callbacks: {
      setTrackStatusText: (msg) => statuses.push(msg),
      updateTrackStatusBadge: () => {},
      updateActionButtonsState: () => {},
      updateDeleteCacheButtonState: () => {}
    },
    api: {
      loadCachedLyrics: (track) => (track.cacheKey === "a" ? deferredA.promise : deferredB.promise)
    }
  });

  const pA = controller.selectPlaylistItem(0, true, "manual");
  const pB = controller.selectPlaylistItem(1, true, "manual");

  deferredB.resolve({
    lyrics: [{ id: "b1", start: 0, end: 2, text: "B line" }],
    syncOffset: 0.2,
    metadata: { source: "whisper" }
  });
  await pB;

  deferredA.resolve({
    lyrics: [{ id: "a1", start: 0, end: 2, text: "Stale A line" }],
    syncOffset: 9.9,
    metadata: { source: "lrc" }
  });
  await pA;

  assert.equal(state.track, trackB);
  assert.equal(state.lyrics[0].text, "B line");
  assert.equal(state.lyricsSource, "whisper");
  assert.equal(offsets.includes(9.9), false);
});

test("TrackController.selectPlaylistItem sets txt_plain state and runs auto-analyze after cancelPromise", async () => {
  const track = { cacheKey: "txt-1", title: "Txt Song", path: "/song.mp3" };
  const cancelDeferred = createDeferred();
  const analyzeCalls = [];
  let timerIdSeq = 1;
  const scheduledTimers = [];

  const state = {
    playlist: [track],
    currentIndex: -1,
    track: null,
    lyrics: [],
    lyricsSource: null,
    embeddedLyricsLines: null,
    plainLyricsSource: null,
    syncOffset: 0,
    activeLineId: null,
    alignSuggestedTrackKey: null,
    shuffle: false,
    shuffleQueue: [],
    history: [],
    forwardHistory: [],
    isTranscribing: false,
    settings: { autoAnalyzeMode: "align", geminiApiKey: "key-123" }
  };

  let statusText = "";
  const controller = new TrackController({
    state,
    player: { loadTrack: () => {}, getCurrentTime: () => 0, isPlaying: () => false },
    playlist: { saveCache: () => {}, render: () => {} },
    lyricsViewer: { setOffset: () => {}, render: () => {}, updateActive: () => {} },
    lyricsJobManager: {
      cancelActiveJob: () => cancelDeferred.promise,
      handleAnalyzeClick: (opts) => analyzeCalls.push(opts)
    },
    embedManager: { updateHighlight: () => {} },
    callbacks: {
      setTrackStatusText: (msg) => { statusText = msg; },
      updateTrackStatusBadge: () => {},
      updateActionButtonsState: () => {},
      updateDeleteCacheButtonState: () => {}
    },
    api: {
      loadCachedLyrics: async () => ({
        lyrics: [
          { id: "txt_001", start: 0, end: 0, text: "Line 1" },
          { id: "txt_002", start: 0, end: 0, text: "Line 2" },
          { id: "txt_003", start: 0, end: 0, text: "Line 3" }
        ],
        hasEmbeddedLyrics: false,
        embeddedPlainLyrics: ["Line 1", "Line 2", "Line 3"],
        plainLyricsSource: "txt_plain",
        metadata: { source: "txt_plain" }
      })
    },
    timers: {
      setTimeout: (fn) => {
        scheduledTimers.push(fn);
        return timerIdSeq++;
      },
      clearTimeout: () => {}
    }
  });

  await controller.selectPlaylistItem(0, true, "manual");
  assert.deepEqual(state.embeddedLyricsLines, ["Line 1", "Line 2", "Line 3"]);
  assert.equal(state.plainLyricsSource, "txt_plain");
  assert.equal(state.lyrics.length, 0);
  assert.match(statusText, /로컬 텍스트\(\.txt\) 가사 3줄 감지됨/);
  assert.equal(scheduledTimers.length, 1);

  const pendingAuto = scheduledTimers[0]();
  assert.equal(analyzeCalls.length, 0); // waits for cancelPromise first
  cancelDeferred.resolve();
  await pendingAuto;
  assert.deepEqual(analyzeCalls, [{ isAuto: true, expectedTrackKey: "txt-1" }]);
});

test("TrackController schedules autoAnalyzeMode=align without geminiApiKey and evaluates cached forced_align quality", async () => {
  const plainTrack = { cacheKey: "plain-no-key", title: "Plain No Key", path: "/plain.mp3" };
  const forcedTrack = { cacheKey: "forced-cached", title: "Forced Cached", path: "/forced.mp3" };
  const scheduledFns = [];
  const analyzeCalls = [];
  let noticeCalls = 0;

  const state = {
    playlist: [plainTrack, forcedTrack],
    currentIndex: -1,
    track: null,
    lyrics: [],
    lyricsSource: null,
    embeddedLyricsLines: null,
    plainLyricsSource: null,
    lastAlignmentQuality: { isLowConfidence: true },
    lrclibMissedTrackKey: "old",
    alignmentNoticeDismissedTrackKey: "old",
    syncOffset: 0,
    activeLineId: null,
    alignSuggestedTrackKey: null,
    shuffle: false,
    shuffleQueue: [],
    history: [],
    forwardHistory: [],
    isTranscribing: false,
    settings: { autoAnalyzeMode: "align", geminiApiKey: "" }
  };

  const controller = new TrackController({
    state,
    player: { loadTrack: () => {}, getCurrentTime: () => 0, isPlaying: () => false },
    playlist: { saveCache: () => {}, render: () => {} },
    lyricsViewer: { setOffset: () => {}, render: () => {}, updateActive: () => {} },
    lyricsJobManager: {
      cancelActiveJob: async () => {},
      handleAnalyzeClick: (opts) => analyzeCalls.push(opts)
    },
    embedManager: { updateHighlight: () => {} },
    callbacks: {
      updateAlignmentNotice: () => { noticeCalls += 1; },
      setTrackStatusText: () => {},
      updateTrackStatusBadge: () => {},
      updateActionButtonsState: () => {},
      updateDeleteCacheButtonState: () => {}
    },
    api: {
      loadCachedLyrics: async (track) => {
        if (track.cacheKey === "plain-no-key") {
          return {
            lyrics: [{ id: "p1", start: 0, end: 0, text: "Line 1" }],
            embeddedPlainLyrics: ["Line 1"],
            plainLyricsSource: "user_plain",
            metadata: { source: "user_plain" }
          };
        }
        return {
          lyrics: [
            { id: "align_001", start: 1, end: 3, text: "A", confidence: 0.7 },
            { id: "align_002", start: 4, end: 6, text: "B", confidence: 0.0 },
            { id: "align_003", start: 7, end: 9, text: "C", confidence: 0.0 }
          ],
          embeddedPlainLyrics: ["A", "B", "C"],
          plainLyricsSource: "lrclib_cached",
          metadata: { source: "forced_align" }
        };
      }
    },
    timers: {
      setTimeout: (fn) => {
        scheduledFns.push(fn);
        return scheduledFns.length;
      },
      clearTimeout: () => {}
    }
  });

  await controller.selectPlaylistItem(0, false, "manual");
  assert.equal(state.lastAlignmentQuality, null);
  assert.equal(state.lrclibMissedTrackKey, null);
  assert.equal(state.alignmentNoticeDismissedTrackKey, null);
  assert.equal(scheduledFns.length, 1);
  await scheduledFns[0]();
  assert.deepEqual(analyzeCalls, [{ isAuto: true, expectedTrackKey: "plain-no-key" }]);

  await controller.selectPlaylistItem(1, false, "manual");
  assert.equal(state.lyricsSource, "forced_align");
  assert.equal(state.lastAlignmentQuality.isLowConfidence, true);
  assert.equal(state.lastAlignmentQuality.reason, "unaligned_tail");
  assert.ok(noticeCalls >= 2);
});

test("TrackController protects editMode on track end and flushes/syncs edit view on manual switch", async () => {
  const trackA = { cacheKey: "ed-a", title: "Edit A", path: "/a.mp3" };
  const trackB = { cacheKey: "ed-b", title: "Edit B", path: "/b.mp3" };
  const calls = [];

  const state = {
    playlist: [trackA, trackB],
    currentIndex: 0,
    track: trackA,
    lyrics: [{ id: "l1", start: 1, end: 3, text: "Unsaved A" }],
    lyricsSource: "whisper",
    embeddedLyricsLines: null,
    plainLyricsSource: null,
    editMode: true,
    syncOffset: 0,
    activeLineId: null,
    alignSuggestedTrackKey: null,
    shuffle: false,
    shuffleQueue: [],
    history: [],
    forwardHistory: [],
    repeatMode: "all",
    isTranscribing: false,
    settings: { autoAnalyzeMode: "off" }
  };

  let statusText = "";
  const controller = new TrackController({
    state,
    player: { loadTrack: (t) => calls.push(`load:${t.cacheKey}`), getCurrentTime: () => 0, isPlaying: () => false },
    playlist: { saveCache: () => {}, render: () => {} },
    lyricsViewer: {
      setOffset: () => {},
      render: () => calls.push("render"),
      updateActive: () => {},
      commitActiveEditInputs: () => calls.push(`commit:${state.lyrics[0]?.text || ""}`),
      resetEditSelection: () => calls.push("resetEdit")
    },
    lyricsJobManager: { cancelActiveJob: async () => {} },
    embedManager: { updateHighlight: () => {} },
    callbacks: {
      setTrackStatusText: (msg) => { statusText = msg; },
      updateTrackStatusBadge: () => {},
      updateActionButtonsState: () => {},
      updateDeleteCacheButtonState: () => {},
      updateAlignmentNotice: () => {}
    },
    api: {
      saveCachedLyrics: async (snap) => calls.push(`save:${snap.track.cacheKey}:${snap.lyrics[0]?.text}`),
      loadCachedLyrics: async () => ({
        lyrics: [{ id: "b1", start: 2, end: 4, text: "Loaded B" }],
        metadata: { source: "forced_align" }
      })
    }
  });

  // 1. handleEnded does NOT auto-advance while editMode === true
  controller.handleEnded();
  assert.equal(state.currentIndex, 0);
  assert.equal(state.track, trackA);
  assert.match(statusText, /가사 편집 모드에서는 곡이 끝나도/);

  // 2. Schedule a debounced edit save, then manually switch to trackB -> commits & flushes BEFORE clearing lyrics
  controller.persistLyricsSoon();
  await controller.selectPlaylistItem(1, false, "manual");
  assert.equal(state.currentIndex, 1);
  assert.equal(state.track, trackB);
  assert.equal(state.lyrics[0].text, "Loaded B");
  assert.equal(calls[0], "commit:Unsaved A");
  assert.equal(calls[1], "save:ed-a:Unsaved A");
  assert.equal(calls[2], "resetEdit");
  assert.ok(calls.includes("render"));
});

test("TrackController detects missing files, skips auto-play/auto-analyze, and relocates track cleanly", async () => {
  const missingTrack = { cacheKey: "miss-1", title: "Missing", path: "/gone/song.mp3", originalOrder: 0 };
  const relocatedObj = { cacheKey: "found-1", title: "Found", path: "/found/song.mp3", url: "file:///found/song.mp3" };
  const loadCalls = [];
  const analyzeCalls = [];
  let statusText = "";

  const state = {
    playlist: [missingTrack],
    currentIndex: -1,
    track: null,
    lyrics: [],
    lyricsSource: null,
    embeddedLyricsLines: null,
    plainLyricsSource: null,
    missingTrackKey: null,
    syncOffset: 0,
    activeLineId: null,
    alignSuggestedTrackKey: null,
    shuffle: false,
    shuffleQueue: [],
    history: [],
    forwardHistory: [],
    isTranscribing: false,
    settings: { autoAnalyzeMode: "analyze" }
  };

  let fileExists = false;
  const controller = new TrackController({
    state,
    player: {
      loadTrack: (t, play) => loadCalls.push({ url: t.url, play }),
      getCurrentTime: () => 0,
      isPlaying: () => false,
      pause: () => {}
    },
    playlist: { saveCache: () => {}, render: () => {} },
    lyricsViewer: { setOffset: () => {}, render: () => {}, updateActive: () => {} },
    lyricsJobManager: {
      cancelActiveJob: async () => {},
      handleAnalyzeClick: (opts) => analyzeCalls.push(opts)
    },
    embedManager: { updateHighlight: () => {} },
    callbacks: {
      setTrackStatusText: (msg) => { statusText = msg; },
      updateTrackStatusBadge: () => {},
      updateActionButtonsState: () => {},
      updateDeleteCacheButtonState: () => {},
      updateAlignmentNotice: () => {}
    },
    api: {
      checkTrackExists: async () => ({ exists: fileExists, code: fileExists ? undefined : "ENOENT" }),
      relocateTrack: async () => ({ ok: true, track: relocatedObj }),
      loadCachedLyrics: async () => null
    }
  });

  await controller.selectPlaylistItem(0, true, "manual");
  assert.equal(state.missingTrackKey, "miss-1");
  assert.deepEqual(loadCalls[0], { url: "", play: false });
  assert.equal(analyzeCalls.length, 0);
  assert.match(statusText, /원본 음원 파일을 찾을 수 없습니다/);

  fileExists = true;
  const ok = await controller.relocateCurrentTrack();
  assert.equal(ok, true);
  assert.equal(state.missingTrackKey, null);
  assert.equal(state.playlist[0].cacheKey, "found-1");
  assert.equal(state.track.cacheKey, "found-1");
  assert.match(statusText, /음원 파일이 다시 연결되었습니다/);
});

test("TrackController restores low-confidence notice on track revisit with silent setOffset and respects syncReviewed", async () => {
  const lowConfTrack = { cacheKey: "low-1", title: "Low Conf", path: "/low.mp3" };
  const reviewedTrack = { cacheKey: "rev-1", title: "Reviewed", path: "/rev.mp3" };
  const setOffsetCalls = [];
  const savedPayloads = [];
  let cachedMap = {
    "low-1": {
      lyrics: [
        { id: "a1", start: 1, end: 3, text: "L1", confidence: 0.8 },
        { id: "a2", start: 4, end: 6, text: "L2", confidence: 0.0 },
        { id: "a3", start: 7, end: 9, text: "L3", confidence: 0.0 }
      ],
      syncOffset: 0.5,
      syncReviewed: false,
      metadata: { source: "forced_align" }
    },
    "rev-1": {
      lyrics: [
        { id: "r1", start: 1, end: 3, text: "R1", confidence: 0.1 },
        { id: "r2", start: 4, end: 6, text: "R2", confidence: 0.0 }
      ],
      syncOffset: 0,
      syncReviewed: true,
      metadata: { source: "forced_align" }
    }
  };

  const state = {
    playlist: [lowConfTrack, reviewedTrack],
    currentIndex: -1,
    track: null,
    lyrics: [],
    lyricsSource: null,
    embeddedLyricsLines: null,
    plainLyricsSource: null,
    lastAlignmentQuality: null,
    syncReviewed: false,
    lrclibMissedTrackKey: null,
    alignmentNoticeDismissedTrackKey: null,
    missingTrackKey: null,
    syncOffset: 0,
    activeLineId: null,
    alignSuggestedTrackKey: null,
    shuffle: false,
    shuffleQueue: [],
    history: [],
    forwardHistory: [],
    isTranscribing: false,
    settings: { autoAnalyzeMode: "off" }
  };

  const controller = new TrackController({
    state,
    player: { loadTrack: () => {}, getCurrentTime: () => 0, isPlaying: () => false },
    playlist: { saveCache: () => {}, render: () => {} },
    lyricsViewer: {
      setOffset: (offset, opts) => {
        setOffsetCalls.push({ offset, opts });
        state.syncOffset = offset;
      },
      render: () => {},
      updateActive: () => {}
    },
    lyricsJobManager: { cancelActiveJob: async () => {} },
    embedManager: { updateHighlight: () => {} },
    callbacks: {
      setTrackStatusText: () => {},
      updateTrackStatusBadge: () => {},
      updateActionButtonsState: () => {},
      updateDeleteCacheButtonState: () => {},
      updateAlignmentNotice: () => {}
    },
    api: {
      loadCachedLyrics: async (t) => cachedMap[t.cacheKey] || null,
      saveCachedLyrics: async (payload) => {
        savedPayloads.push(payload);
      }
    }
  });

  await controller.selectPlaylistItem(0, false, "manual");
  assert.equal(state.lyricsSource, "forced_align");
  assert.equal(state.lastAlignmentQuality?.isLowConfidence, true);
  assert.equal(savedPayloads.length, 0);
  assert.ok(setOffsetCalls.length > 0 && setOffsetCalls.every((c) => c.opts?.silent === true));

  await controller.selectPlaylistItem(1, false, "manual");
  assert.equal(state.lyricsSource, "forced_align");
  assert.equal(state.syncReviewed, true);
  assert.equal(state.lastAlignmentQuality, null);

  await controller.selectPlaylistItem(0, false, "manual");
  assert.equal(state.syncReviewed, false);
  assert.equal(state.lastAlignmentQuality?.isLowConfidence, true);
});

test("TrackController guards NaN index, missing relocated track, loadCachedLyrics reject, and cancelPendingSaveForKey", async () => {
  const trackA = { cacheKey: "tc-a", title: "A", path: "/a.mp3" };
  const trackB = { cacheKey: "tc-b", title: "B", path: "/b.mp3" };
  const state = {
    playlist: [trackA, trackB],
    currentIndex: 0,
    track: trackA,
    lyrics: [{ id: "1", start: 0, end: 1, text: "line" }],
    lyricsSource: "whisper",
    embeddedLyricsLines: null,
    plainLyricsSource: null,
    syncOffset: 0,
    history: [],
    forwardHistory: [],
    shuffle: false,
    shuffleQueue: [],
    repeatMode: "all",
    settings: { autoAnalyzeMode: "off" }
  };

  let statusText = "";
  const clearedTimers = [];
  const saved = [];
  const controller = new TrackController({
    state,
    player: { loadTrack: () => {}, getCurrentTime: () => 0, isPlaying: () => false },
    playlist: { saveCache: () => {}, render: () => {} },
    lyricsViewer: { setOffset: () => {}, render: () => {}, updateActive: () => {} },
    lyricsJobManager: { cancelActiveJob: async () => {} },
    embedManager: { updateHighlight: () => {} },
    callbacks: {
      setTrackStatusText: (msg) => { statusText = msg; },
      updateTrackStatusBadge: () => {},
      updateActionButtonsState: () => {},
      updateDeleteCacheButtonState: () => {},
      updateAlignmentNotice: () => {}
    },
    api: {
      loadCachedLyrics: async () => { throw new Error("disk_fail"); },
      saveCachedLyrics: async (p) => saved.push(p),
      relocateTrack: async () => {
        // Remove trackA from playlist while dialog is open
        state.playlist.splice(0, 1);
        return { ok: true, track: { cacheKey: "tc-new", title: "New", path: "/new.mp3" } };
      }
    },
    timers: {
      setTimeout: () => 42,
      clearTimeout: (id) => clearedTimers.push(id)
    }
  });

  // 1) NaN index is ignored safely
  await controller.selectPlaylistItem(NaN, false);
  assert.equal(state.track, trackA);

  // 2) loadCachedLyrics rejection does not leave UI stuck
  await controller.selectPlaylistItem(0, false, "manual");
  assert.doesNotMatch(statusText, /불러오는 중/);

  // 3) cancelPendingSaveForKey clears pending debounce timer
  state.lyrics = [{ id: "1", start: 0, end: 1, text: "line" }];
  controller.persistLyricsSoon();
  assert.equal(controller.saveTimers.has("tc-a"), true);
  controller.cancelPendingSaveForKey("tc-a");
  assert.equal(controller.saveTimers.has("tc-a"), false);
  assert.ok(clearedTimers.includes(42));

  // 4) relocateCurrentTrack returns false without overwriting trackB when trackA was removed
  state.track = trackA;
  state.currentIndex = 0;
  const relocated = await controller.relocateCurrentTrack();
  assert.equal(relocated, false);
  assert.equal(state.playlist[0], trackB);
});
