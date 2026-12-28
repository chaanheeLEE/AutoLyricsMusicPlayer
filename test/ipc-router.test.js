const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { IPC_CHANNELS } = require("../src/main/ipc/channels");
const { resolveExportDefaultPath } = require("../src/main/ipc/lyrics-ipc");
const { registerIpcHandlers } = require("../src/main/core/ipc-router");

function createMockIpcMain() {
  const handleHandlers = new Map();
  const onHandlers = new Map();
  const duplicateRegistrations = [];

  return {
    handleHandlers,
    onHandlers,
    duplicateRegistrations,
    handle(channel, fn) {
      if (handleHandlers.has(channel)) {
        duplicateRegistrations.push(`handle:${channel}`);
      }
      handleHandlers.set(channel, fn);
    },
    on(channel, fn) {
      if (onHandlers.has(channel)) {
        duplicateRegistrations.push(`on:${channel}`);
      }
      onHandlers.set(channel, fn);
    },
    async invoke(channel, ...args) {
      const fn = handleHandlers.get(channel);
      if (!fn) throw new Error(`Missing handle handler for ${channel}`);
      return await fn({}, ...args);
    },
    emitOn(channel, ...args) {
      const fn = onHandlers.get(channel);
      if (!fn) throw new Error(`Missing on listener for ${channel}`);
      return fn({}, ...args);
    }
  };
}

function createMockWindow(initialState = {}) {
  const sent = [];
  let destroyed = Boolean(initialState.destroyed);
  let visible = Boolean(initialState.visible);
  let maximized = Boolean(initialState.maximized);
  let movable = initialState.movable ?? true;
  const ignoreMouseCalls = [];

  return {
    sent,
    ignoreMouseCalls,
    isDestroyed: () => destroyed,
    setDestroyed: (val) => { destroyed = val; },
    showInactive: () => { visible = true; },
    hide: () => { visible = false; },
    isVisible: () => visible,
    setMovable: (val) => { movable = val; },
    isMovable: () => movable,
    setIgnoreMouseEvents: (ignore, options) => { ignoreMouseCalls.push({ ignore, options }); },
    minimize: () => { sent.push({ method: "minimize" }); },
    maximize: () => { maximized = true; },
    unmaximize: () => { maximized = false; },
    isMaximized: () => maximized,
    close: () => { sent.push({ method: "close" }); },
    webContents: {
      send(channel, ...args) {
        sent.push({ channel, args });
      }
    }
  };
}

function createHarness(customOverrides = {}) {
  const ipcMain = createMockIpcMain();
  const mainWindow = customOverrides.mainWindow ?? createMockWindow();
  const floatingWindow = customOverrides.floatingWindow ?? createMockWindow();
  const appliedVisuals = [];

  const windowManager = customOverrides.windowManager || {
    getMainWindow: () => mainWindow,
    getFloatingWindow: () => floatingWindow,
    createFloatingWindow: async () => floatingWindow,
    applyVisualsToFloating: (settings) => {
      appliedVisuals.push(settings);
    }
  };

  const defaults = {
    ipcMain,
    dialog: {
      showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
      showSaveDialog: async () => ({ canceled: true, filePath: null })
    },
    app: {
      getPath: (name) => `/mock/${name}`
    },
    fs: {
      stat: async () => ({ size: 1024, mtimeMs: 123456 }),
      writeFile: async () => {}
    },
    cacheManager: {
      getTrackCacheKey: (t) => `key:${t.path}`,
      loadLyricsCache: async () => null,
      saveLyricsCache: async () => ({ ok: true }),
      getLyricsCacheStatuses: async () => ({}),
      deleteTrackCache: async () => ({ ok: true }),
      clearLyricsCache: async () => ({ ok: true })
    },
    settingsManager: {
      loadSettings: async () => ({ theme: "lyra" }),
      saveSettings: async (s) => ({ ...s, saved: true })
    },
    mediaHelper: {
      extractTrackMetadata: async () => ({ artist: "Artist", title: "Title", duration: 180 }),
      extractAlbumArt: async () => "data:image/png;base64,AAA",
      clearAlbumArtCache: async () => ({ ok: true })
    },
    lyricsAligner: {
      alignAndInterpolateLyrics: async () => ({ ok: true, lyrics: [] })
    },
    lyricsTagger: {
      embedLyricsToAudio: async () => ({ ok: true })
    },
    modelManager: {
      listModels: async () => [],
      downloadModel: async () => ({ ok: true }),
      cancelDownload: () => ({ ok: true }),
      deleteModel: async () => ({ ok: true })
    },
    cudaManager: {
      getCudaStatus: async () => ({ installed: false }),
      downloadCudaPack: async () => ({ ok: true }),
      cancelCudaDownload: () => ({ ok: true }),
      deleteCudaPack: async () => ({ ok: true })
    },
    vocalModelManager: {
      getVocalModelStatus: async () => ({ installed: false }),
      downloadVocalModel: async () => ({ ok: true }),
      cancelVocalModelDownload: () => ({ ok: true }),
      deleteVocalModel: async () => ({ ok: true })
    },
    lyricsScraper: {
      scrapeLyrics: async () => {
        throw new Error("mock_not_found");
      }
    },
    startTranscription: () => ({
      promise: Promise.resolve([]),
      cancel() {}
    })
  };

  const overrides = { ...defaults, ...customOverrides, ipcMain };
  const controls = registerIpcHandlers(windowManager, overrides);

  return {
    ipcMain,
    mainWindow,
    floatingWindow,
    windowManager,
    appliedVisuals,
    controls
  };
}

test("IPC_CHANNELS matches all preload.js channels and registers every invoke/send channel cleanly", async () => {
  const preloadSrc = await fs.readFile(path.join(__dirname, "../src/main/preload.js"), "utf8");
  const invokeChannels = [...preloadSrc.matchAll(/ipcRenderer\.invoke\(\s*"([^"]+)"/g)].map((m) => m[1]);
  const sendChannels = [...preloadSrc.matchAll(/ipcRenderer\.send\(\s*"([^"]+)"/g)].map((m) => m[1]);
  const onChannels = [...preloadSrc.matchAll(/ipcRenderer\.(?:on|removeAllListeners)\(\s*"([^"]+)"/g)].map((m) => m[1]);

  const allPreloadChannels = new Set([...invokeChannels, ...sendChannels, ...onChannels]);
  const constantValues = Object.values(IPC_CHANNELS);

  assert.equal(constantValues.length, new Set(constantValues).size);
  assert.equal(constantValues.length, 49);

  for (const channel of allPreloadChannels) {
    assert.ok(constantValues.includes(channel), `Missing preload channel in IPC_CHANNELS: ${channel}`);
  }

  const { ipcMain } = createHarness();
  assert.deepEqual(ipcMain.duplicateRegistrations, []);

  for (const ch of invokeChannels) {
    assert.ok(ipcMain.handleHandlers.has(ch), `Unregistered ipcMain.handle channel: ${ch}`);
  }
  for (const ch of sendChannels) {
    assert.ok(ipcMain.onHandlers.has(ch), `Unregistered ipcMain.on channel: ${ch}`);
  }
});

test("track-ipc opens multi-selected tracks filtering failed stats and handles string/object metadata & prefetch", async () => {
  const prefetchCalls = [];
  const { ipcMain } = createHarness({
    dialog: {
      showOpenDialog: async () => ({
        canceled: false,
        filePaths: ["/music/ok.mp3", "/music/missing.mp3"]
      })
    },
    fs: {
      stat: async (filePath) => {
        if (filePath.includes("missing")) throw new Error("ENOENT");
        return { size: 4096, mtimeMs: 999 };
      }
    },
    cacheManager: {
      getTrackCacheKey: (t) => `ck:${path.basename(t.path)}`,
      loadLyricsCache: async (t) => { prefetchCalls.push(`cache:${t.path}`); return null; }
    },
    mediaHelper: {
      extractTrackMetadata: async (p, ck) => {
        prefetchCalls.push(`meta:${p}:${ck}`);
        return { title: "Real Title", artist: "Singer", duration: 200 };
      },
      extractAlbumArt: async (p, ck) => {
        prefetchCalls.push(`art:${p}:${ck}`);
        return "art-url";
      }
    }
  });

  const tracks = await ipcMain.invoke(IPC_CHANNELS.TRACK_OPEN);
  assert.equal(tracks.length, 1);
  assert.equal(tracks[0].title, "Real Title");
  assert.equal(tracks[0].cacheKey, "ck:ok.mp3");

  assert.equal(await ipcMain.invoke(IPC_CHANNELS.TRACK_GET_ALBUM_ART, "/music/a.mp3"), "art-url");
  assert.equal(await ipcMain.invoke(IPC_CHANNELS.TRACK_GET_ALBUM_ART, { path: "/music/b.mp3", cacheKey: "k1" }), "art-url");
  assert.equal(await ipcMain.invoke(IPC_CHANNELS.TRACK_GET_METADATA, {}), null);

  assert.equal(await ipcMain.invoke(IPC_CHANNELS.TRACK_PREFETCH, { path: "/music/p.mp3", cacheKey: "ckp" }), true);
  assert.equal(prefetchCalls.includes("cache:/music/p.mp3"), true);
  assert.equal(prefetchCalls.includes("art:/music/p.mp3:ckp"), true);
  assert.equal(prefetchCalls.includes("meta:/music/p.mp3:ckp"), true);
  assert.equal(await ipcMain.invoke(IPC_CHANNELS.TRACK_PREFETCH, null), false);
});

test("lyrics-ipc handles export LRC/VTT formats and embed-to-file cache updates", async () => {
  const written = [];
  const savedCaches = [];
  let saveDialogResult = { canceled: false, filePath: "/out/song.vtt" };

  const { ipcMain } = createHarness({
    dialog: {
      showSaveDialog: async () => saveDialogResult
    },
    fs: {
      writeFile: async (filePath, content) => {
        written.push({ filePath, content });
      }
    },
    lyricsTagger: {
      embedLyricsToAudio: async (trackPath) => (
        trackPath.includes("fail") ? { ok: false, error: "ffmpeg_fail" } : { ok: true }
      )
    },
    cacheManager: {
      loadLyricsCache: async () => null,
      saveLyricsCache: async (payload) => { savedCaches.push(payload); return { ok: true }; },
      deleteTrackCache: async () => ({ ok: true })
    }
  });

  assert.deepEqual(
    await ipcMain.invoke(IPC_CHANNELS.LYRICS_EXPORT, { lyrics: [] }),
    { ok: false, error: "no_lyrics" }
  );

  const exportRes = await ipcMain.invoke(IPC_CHANNELS.LYRICS_EXPORT, {
    lyrics: [{ start: 1, end: 2, text: "Hello" }],
    format: "vtt",
    syncOffset: 0.5,
    trackTitle: "Song"
  });
  assert.deepEqual(exportRes, { ok: true, filePath: "/out/song.vtt" });
  assert.match(written[0].content, /^WEBVTT/);
  assert.match(written[0].content, /Hello/);

  saveDialogResult = { canceled: true, filePath: null };
  assert.deepEqual(
    await ipcMain.invoke(IPC_CHANNELS.LYRICS_EXPORT, { lyrics: [{ start: 0, end: 1, text: "A" }] }),
    { ok: false, cancelled: true }
  );

  assert.deepEqual(
    await ipcMain.invoke(IPC_CHANNELS.LYRICS_EMBED_TO_FILE, { lyrics: [{ text: "A" }] }),
    { ok: false, error: "no_track_path" }
  );

  const track = { path: "/music/song.mp3" };
  await ipcMain.invoke(IPC_CHANNELS.LYRICS_EMBED_TO_FILE, {
    track,
    lyrics: [{ start: 0, end: 2, text: "Line 1" }],
    syncOffset: 0
  });
  assert.equal(savedCaches.length, 1);
  assert.equal(savedCaches[0].metadata.source, "embedded_lrc");
  assert.equal(savedCaches[0].hasEmbeddedLyrics, true);

  await ipcMain.invoke(IPC_CHANNELS.LYRICS_EMBED_TO_FILE, {
    track,
    lyrics: [{ id: "plain_001", start: 0, end: 0, text: "Plain only line" }],
    syncOffset: 0
  });
  assert.equal(savedCaches.length, 2);
  assert.equal(savedCaches[1].metadata.source, "embedded_plain");
  assert.equal(savedCaches[1].plainLyricsSource, "embedded_plain");

  await ipcMain.invoke(IPC_CHANNELS.LYRICS_EMBED_TO_FILE, {
    trackPath: "/music/fail.mp3",
    track,
    lyrics: [{ start: 0, end: 2, text: "Line 1" }]
  });
  assert.equal(savedCaches.length, 2);
});

test("transcription-ipc forwards progress with jobId, isolates vocal path, and blocks stale cancelled events", async () => {
  const capturedWorkerOptions = [];
  let lateProgressEmit = null;
  let resolveSlowJob = null;

  const { ipcMain, mainWindow } = createHarness({
    vocalModelManager: {
      getVocalModelStatus: async () => ({ installed: true, modelPath: "/models/vocal.onnx" })
    },
    transcribeAudioWithGemini: async (_key, _path, _dur, _model, opts) => {
      assert.equal(opts.language, "ko");
      return [{ start: 0, end: 2, text: "가사" }];
    },
    startTranscription: (_track, workerOpts, onProgress) => {
      capturedWorkerOptions.push(workerOpts);
      lateProgressEmit = onProgress;
      return {
        promise: new Promise((resolve) => {
          resolveSlowJob = resolve;
        }),
        cancel() {}
      };
    }
  });

  // 1. Gemini missing api key & happy path
  assert.deepEqual(
    await ipcMain.invoke(IPC_CHANNELS.TRANSCRIPTION_START, { track: { path: "/a.mp3" }, options: { sttEngine: "gemini" } }),
    { ok: false, error: "missing_api_key" }
  );

  const geminiRes = await ipcMain.invoke(IPC_CHANNELS.TRANSCRIPTION_START, {
    track: { path: "/a.mp3", duration: 120 },
    options: { sttEngine: "gemini", geminiApiKey: "secret", language: "ko", jobId: 77 }
  });
  assert.equal(geminiRes.ok, true);
  assert.equal(mainWindow.sent[0].channel, IPC_CHANNELS.TRANSCRIPTION_PROGRESS);
  assert.equal(mainWindow.sent[0].args[0].jobId, 77);

  // 2. Whisper vocalIsolation + cancellation blocks late progress
  mainWindow.sent.length = 0;
  const whisperPromise = ipcMain.invoke(IPC_CHANNELS.TRANSCRIPTION_START, {
    track: { path: "/b.mp3" },
    options: { vocalIsolation: true, jobId: 88 }
  });

  // Give microtask a turn so startTranscription runs after awaiting getVocalModelStatus
  await new Promise((r) => setImmediate(r));
  assert.equal(capturedWorkerOptions[0].vocalModelPath, "/models/vocal.onnx");

  await ipcMain.invoke(IPC_CHANNELS.TRANSCRIPTION_CANCEL);
  lateProgressEmit({ type: "progress", percent: 0.9 });
  assert.equal(mainWindow.sent.length, 0);

  resolveSlowJob([{ start: 0, end: 1, text: "late" }]);
  const cancelledRes = await whisperPromise;
  assert.deepEqual(cancelledRes, { ok: false, cancelled: true, error: "cancelled" });
});

test("transcription-ipc aborts superseded lyrics:align call and cleans up active controller", async () => {
  const signals = [];
  const callbacks = [];
  let resolvers = [];

  const { ipcMain, mainWindow } = createHarness({
    lyricsAligner: {
      alignAndInterpolateLyrics: (_payload, opts) => {
        signals.push(opts.signal);
        callbacks.push(opts.onProgress);
        return new Promise((resolve) => resolvers.push(resolve));
      }
    }
  });

  const p1 = ipcMain.invoke(IPC_CHANNELS.LYRICS_ALIGN, { jobId: 1 });
  const p2 = ipcMain.invoke(IPC_CHANNELS.LYRICS_ALIGN, { jobId: 2 });

  assert.equal(signals[0].aborted, true);
  assert.equal(signals[1].aborted, false);

  // Stale progress from aborted p1 is ignored; p2 progress is delivered
  callbacks[0]({ stage: "matching" });
  callbacks[1]({ stage: "matching" });
  assert.equal(mainWindow.sent.length, 1);
  assert.equal(mainWindow.sent[0].args[0].jobId, 2);

  resolvers[0]({ ok: false, cancelled: true });
  resolvers[1]({ ok: true, lyrics: [] });
  await Promise.all([p1, p2]);
});

test("transcription-ipc LRCLIB pre-lookup upgrades to forced_align, bypasses vocalIsolation, and evaluates quality", async () => {
  const capturedWorkerOptions = [];
  const scraperCalls = [];
  let vocalStatusCalls = 0;

  const { ipcMain, mainWindow } = createHarness({
    vocalModelManager: {
      getVocalModelStatus: async () => {
        vocalStatusCalls += 1;
        return { installed: true, modelPath: "/models/vocal.onnx" };
      },
      downloadVocalModel: async () => ({ ok: true }),
      cancelVocalModelDownload: () => ({ ok: true }),
      deleteVocalModel: async () => ({ ok: true })
    },
    lyricsScraper: {
      scrapeLyrics: async (track, _whisper, _custom, opts) => {
        scraperCalls.push({ title: track.title, opts });
        return "Line one\nLine two\nLine three\nLine four\nLine five";
      }
    },
    startTranscription: (_track, workerOptions) => {
      capturedWorkerOptions.push(workerOptions);
      return {
        promise: Promise.resolve([
          { id: "align_001", start: 1, end: 3, text: "Line one", confidence: 0.8 },
          { id: "align_002", start: 4, end: 6, text: "Line two", confidence: 0.7 },
          { id: "align_003", start: 7, end: 9, text: "Line three", confidence: 0.0 },
          { id: "align_004", start: 10, end: 12, text: "Line four", confidence: 0.0 },
          { id: "align_005", start: 13, end: 15, text: "Line five", confidence: 0.6 }
        ]),
        cancel() {}
      };
    }
  });

  const hitRes = await ipcMain.invoke(IPC_CHANNELS.TRANSCRIPTION_START, {
    track: { path: "/song.mp3", title: "Sample Song", artist: "Artist", duration: 180 },
    options: { vocalIsolation: true, lrclibPreLookup: true, jobId: 10 }
  });

  assert.equal(scraperCalls.length, 1);
  assert.equal(scraperCalls[0].opts.strictMetadataMatch, true);
  assert.equal(vocalStatusCalls, 0); // Policy A4: bypassed vocalIsolation during forced align
  assert.equal(capturedWorkerOptions[0].vocalIsolation, false);
  assert.equal(capturedWorkerOptions[0].vocalModelPath, undefined);
  assert.deepEqual(capturedWorkerOptions[0].alignLyricsLines, [
    "Line one", "Line two", "Line three", "Line four", "Line five"
  ]);
  assert.equal(hitRes.ok, true);
  assert.equal(hitRes.source, "forced_align");
  assert.equal(hitRes.plainLyricsSource, "lrclib_cached");
  assert.equal(hitRes.lrclibMissed, false);
  assert.equal(hitRes.alignmentQuality.isLowConfidence, true);
  assert.equal(hitRes.alignmentQuality.reason, "unaligned_tail");
  assert.equal(mainWindow.sent[0].args[0].stage, "align_scraping");
});

test("transcription-ipc falls back to whisper on LRCLIB miss, respects opt-out/skipForcedAlign, and aborts LRCLIB on cancel", async () => {
  const scraperCalls = [];
  const startCalls = [];
  let pendingScrapeSignal = null;
  let resolvePendingScrape = null;

  const { ipcMain } = createHarness({
    vocalModelManager: {
      getVocalModelStatus: async () => ({ installed: true, modelPath: "/models/vocal.onnx" }),
      downloadVocalModel: async () => ({ ok: true }),
      cancelVocalModelDownload: () => ({ ok: true }),
      deleteVocalModel: async () => ({ ok: true })
    },
    lyricsScraper: {
      scrapeLyrics: async (_track, _w, _c, opts) => {
        scraperCalls.push(opts);
        if (scraperCalls.length === 1) {
          throw new Error("not_found");
        }
        pendingScrapeSignal = opts.signal;
        return new Promise((resolve, reject) => {
          resolvePendingScrape = resolve;
          opts.signal.addEventListener("abort", () => {
            const err = new Error("cancelled");
            err.cancelled = true;
            reject(err);
          }, { once: true });
        });
      }
    },
    startTranscription: (_track, workerOptions) => {
      startCalls.push(workerOptions);
      return {
        promise: Promise.resolve([{ id: "line_001", start: 1, end: 3, text: "Whisper line" }]),
        cancel() {}
      };
    }
  });

  // 1. LRCLIB miss -> whisper fallback with vocalIsolation kept
  const missRes = await ipcMain.invoke(IPC_CHANNELS.TRANSCRIPTION_START, {
    track: { path: "/miss.mp3", title: "Unknown Song", duration: 180 },
    options: { vocalIsolation: true, lrclibPreLookup: true }
  });
  assert.equal(missRes.ok, true);
  assert.equal(missRes.source, "whisper");
  assert.equal(missRes.lrclibMissed, true);
  assert.equal(startCalls[0].vocalIsolation, true);
  assert.equal(startCalls[0].vocalModelPath, "/models/vocal.onnx");

  // 2. Opt-out / skipForcedAlign skips LRCLIB completely
  const skipRes = await ipcMain.invoke(IPC_CHANNELS.TRANSCRIPTION_START, {
    track: { path: "/skip.mp3", title: "Skip Song", duration: 180 },
    options: { skipForcedAlign: true, alignLyricsLines: ["Should be skipped"] }
  });
  assert.equal(skipRes.source, "whisper");
  assert.equal(skipRes.lrclibMissed, false);
  assert.equal(scraperCalls.length, 1);

  // 3. Cancel while LRCLIB pre-lookup is pending -> never starts Whisper
  const pendingPromise = ipcMain.invoke(IPC_CHANNELS.TRANSCRIPTION_START, {
    track: { path: "/cancel.mp3", title: "Cancel During Lookup", duration: 180 },
    options: { lrclibPreLookup: true }
  });
  await new Promise((r) => setImmediate(r));
  await ipcMain.invoke(IPC_CHANNELS.TRANSCRIPTION_CANCEL);
  if (resolvePendingScrape) {
    resolvePendingScrape("unused");
  }
  const cancelledRes = await pendingPromise;
  assert.equal(pendingScrapeSignal.aborted, true);
  assert.equal(startCalls.length, 2);
  assert.deepEqual(cancelledRes, { ok: false, cancelled: true, error: "cancelled" });
});

test("models-ipc forwards download progress only when mainWindow is alive", async () => {
  const { ipcMain, mainWindow } = createHarness({
    modelManager: {
      listModels: async () => [{ id: "base" }],
      downloadModel: async (_id, onProgress) => {
        onProgress({ percent: 0.5 });
        return { ok: true };
      },
      cancelDownload: () => ({ ok: true }),
      deleteModel: async () => ({ ok: true })
    },
    cudaManager: {
      getCudaStatus: async () => ({ installed: true }),
      downloadCudaPack: async (onProgress) => {
        onProgress({ percent: 0.7 });
        return { ok: true };
      },
      cancelCudaDownload: () => ({ ok: true }),
      deleteCudaPack: async () => ({ ok: true })
    },
    vocalModelManager: {
      getVocalModelStatus: async () => ({ installed: true }),
      downloadVocalModel: async (onProgress) => {
        onProgress({ percent: 0.9 });
        return { ok: true };
      },
      cancelVocalModelDownload: () => ({ ok: true }),
      deleteVocalModel: async () => ({ ok: true })
    }
  });

  await ipcMain.invoke(IPC_CHANNELS.MODELS_DOWNLOAD, "base");
  await ipcMain.invoke(IPC_CHANNELS.CUDA_DOWNLOAD);
  await ipcMain.invoke(IPC_CHANNELS.VOCAL_MODEL_DOWNLOAD);

  assert.deepEqual(
    mainWindow.sent.map((entry) => entry.channel),
    [
      IPC_CHANNELS.MODELS_DOWNLOAD_PROGRESS,
      IPC_CHANNELS.CUDA_DOWNLOAD_PROGRESS,
      IPC_CHANNELS.VOCAL_MODEL_DOWNLOAD_PROGRESS
    ]
  );

  mainWindow.setDestroyed(true);
  await ipcMain.invoke(IPC_CHANNELS.MODELS_DOWNLOAD, "base");
  assert.equal(mainWindow.sent.length, 3);
});

test("window-settings-ipc toggles floating state, updates lock/visuals, clears caches, and toggles maximize", async () => {
  const { ipcMain, mainWindow, floatingWindow, appliedVisuals } = createHarness();

  assert.equal(await ipcMain.invoke(IPC_CHANNELS.FLOATING_TOGGLE, true), true);
  assert.equal(await ipcMain.invoke(IPC_CHANNELS.FLOATING_TOGGLE, false), false);

  ipcMain.emitOn(IPC_CHANNELS.FLOATING_SET_LOCKED, true);
  assert.equal(floatingWindow.isMovable(), false);
  assert.equal(floatingWindow.sent[0].channel, IPC_CHANNELS.FLOATING_LOCKED);
  assert.deepEqual(floatingWindow.sent[0].args, [true]);

  ipcMain.emitOn(IPC_CHANNELS.FLOATING_UPDATE_LINE, { text: "Line" });
  assert.equal(floatingWindow.sent[1].channel, IPC_CHANNELS.FLOATING_LINE);

  ipcMain.emitOn(IPC_CHANNELS.FLOATING_SET_IGNORE_MOUSE, true, { forward: true });
  assert.deepEqual(floatingWindow.ignoreMouseCalls[0], { ignore: true, options: { forward: true } });

  ipcMain.emitOn(IPC_CHANNELS.PLAYBACK_COMMAND, "toggle");
  assert.equal(mainWindow.sent[0].channel, IPC_CHANNELS.PLAYBACK_COMMAND);

  const saved = await ipcMain.invoke(IPC_CHANNELS.SETTINGS_SAVE, { floatingOpacity: 0.9 });
  assert.equal(saved.saved, true);
  assert.equal(appliedVisuals.length, 1);

  ipcMain.emitOn(IPC_CHANNELS.FLOATING_PREVIEW_VISUALS, { floatingOpacity: 0.25, floatingBgColor: "#123456" });
  ipcMain.emitOn(IPC_CHANNELS.FLOATING_PREVIEW_VISUALS, null);
  assert.equal(appliedVisuals.length, 2);
  assert.equal(appliedVisuals[1].floatingOpacity, 0.25);
  assert.equal(appliedVisuals[1].floatingBgColor, "#123456");

  assert.deepEqual(await ipcMain.invoke(IPC_CHANNELS.CACHE_CLEAR), { ok: true });
  assert.equal(await ipcMain.invoke(IPC_CHANNELS.APP_GET_DATA_PATH), "/mock/userData");

  assert.deepEqual(await ipcMain.invoke(IPC_CHANNELS.WINDOW_TOGGLE_MAXIMIZE), { isMaximized: true });
  assert.deepEqual(await ipcMain.invoke(IPC_CHANNELS.WINDOW_TOGGLE_MAXIMIZE), { isMaximized: false });

  mainWindow.setDestroyed(true);
  assert.deepEqual(await ipcMain.invoke(IPC_CHANNELS.WINDOW_TOGGLE_MAXIMIZE), { isMaximized: false });
});

test("lyrics-ipc defaults export path to audio basename and track-ipc checks/relocates missing files with cache migration", async () => {
  assert.equal(
    resolveExportDefaultPath({ trackPath: "/music/04.My_Song.flac", trackTitle: "Ignored Title" }, "lrc"),
    path.join("/music", "04.My_Song.lrc")
  );
  assert.equal(
    resolveExportDefaultPath({ trackFileName: "02.Track Name.mp3", trackTitle: "Ignored" }, "vtt"),
    "02.Track Name.vtt"
  );
  assert.equal(
    resolveExportDefaultPath({ trackTitle: "Bad:Title?" }, "lrc"),
    "Bad_Title_.lrc"
  );

  let capturedDefaultPath = null;
  const savedCaches = [];
  const cacheMap = new Map([
    [
      "old-key",
      {
        lyrics: [{ id: "1", start: 1, end: 3, text: "Old cached line" }],
        syncOffset: 0.3,
        embeddedPlainLyrics: ["Old cached line"],
        plainLyricsSource: "user_plain",
        hasEmbeddedLyrics: false,
        metadata: { source: "forced_align" }
      }
    ]
  ]);

  const { ipcMain } = createHarness({
    dialog: {
      showSaveDialog: async (_win, opts) => {
        capturedDefaultPath = opts.defaultPath;
        return { canceled: true, filePath: null };
      },
      showOpenDialog: async () => ({
        canceled: false,
        filePaths: ["/relocated/new_name.flac"]
      })
    },
    fs: {
      stat: async (filePath) => {
        if (filePath.includes("missing")) {
          const err = new Error("ENOENT");
          err.code = "ENOENT";
          throw err;
        }
        return { size: 2048, mtimeMs: 555 };
      }
    },
    cacheManager: {
      getTrackCacheKey: (t) => `key:${path.basename(t.path)}`,
      loadLyricsCache: async (t) => cacheMap.get(t.cacheKey) || null,
      getLyricsCacheStatuses: async (keys) => Object.fromEntries(keys.map((k) => [k, { kind: "synced", label: "Y", tooltip: "싱크 완료" }])),
      saveLyricsCache: async (payload) => {
        savedCaches.push(payload);
        cacheMap.set(payload.track.cacheKey, payload);
        return { ok: true };
      }
    }
  });

  await ipcMain.invoke(IPC_CHANNELS.LYRICS_EXPORT, {
    lyrics: [{ start: 1, end: 2, text: "Hi" }],
    format: "lrc",
    trackPath: "/audio/01_sample.mp3",
    trackTitle: "Pretty Title"
  });
  assert.equal(capturedDefaultPath, path.join("/audio", "01_sample.lrc"));

  assert.deepEqual(await ipcMain.invoke(IPC_CHANNELS.TRACK_CHECK_EXISTS, "/audio/ok.mp3"), { exists: true });
  assert.deepEqual(
    await ipcMain.invoke(IPC_CHANNELS.TRACK_CHECK_EXISTS, "/audio/missing.mp3"),
    { exists: false, code: "ENOENT" }
  );

  const relocateRes = await ipcMain.invoke(IPC_CHANNELS.TRACK_RELOCATE, {
    path: "/audio/missing.mp3",
    cacheKey: "old-key"
  });
  assert.equal(relocateRes.ok, true);
  assert.equal(relocateRes.track.cacheKey, "key:new_name.flac");
  assert.equal(savedCaches.length, 1);
  assert.equal(savedCaches[0].track.cacheKey, "key:new_name.flac");
  assert.equal(savedCaches[0].lyrics[0].text, "Old cached line");

  const missingStartRes = await ipcMain.invoke(IPC_CHANNELS.TRANSCRIPTION_START, {
    track: { path: "/audio/missing.mp3", title: "Missing Track" },
    options: {}
  });
  assert.equal(missingStartRes.ok, false);
  assert.equal(missingStartRes.errorCode, "file_not_found");

  const statusBatchRes = await ipcMain.invoke(IPC_CHANNELS.LYRICS_CACHE_STATUS_BATCH, ["old-key"]);
  assert.deepEqual(statusBatchRes, { "old-key": { kind: "synced", label: "Y", tooltip: "싱크 완료" } });
});

test("transcription-ipc strips CLI-only debugTracePath and collectMetrics options from Renderer payloads", async () => {
  let capturedWorkerOptions = null;
  const { ipcMain } = createHarness({
    startTranscription: (_track, workerOpts) => {
      capturedWorkerOptions = workerOpts;
      return {
        promise: Promise.resolve([{ id: "align_001", start: 1, end: 2, text: "line 1", confidence: 0.9 }]),
        cancel() {}
      };
    }
  });

  const res = await ipcMain.invoke(IPC_CHANNELS.TRANSCRIPTION_START, {
    track: { path: "/audio/ok.mp3", title: "Safe Track" },
    options: {
      debugTracePath: "C:\\temp\\forbidden.json",
      collectMetrics: true,
      alignLyricsLines: ["line 1"]
    }
  });

  assert.equal(res.ok, true);
  assert.ok(capturedWorkerOptions);
  assert.equal("debugTracePath" in capturedWorkerOptions, false);
  assert.equal("collectMetrics" in capturedWorkerOptions, false);
  assert.deepEqual(capturedWorkerOptions.alignLyricsLines, ["line 1"]);
});

test("transcription-ipc honors forcedAlignOnly without calling Whisper or paid Gemini API", async () => {
  let startCalled = 0;
  let geminiCalled = 0;
  let capturedOpts = null;

  const { ipcMain } = createHarness({
    startTranscription: (_track, opts) => {
      startCalled += 1;
      capturedOpts = opts;
      return {
        promise: Promise.resolve([{ id: "align_001", start: 1, end: 2, text: "line 1", confidence: 0.9 }]),
        cancel() {}
      };
    },
    transcribeAudioWithGemini: async () => {
      geminiCalled += 1;
      return [];
    }
  });

  const skippedRes = await ipcMain.invoke(IPC_CHANNELS.TRANSCRIPTION_START, {
    track: { path: "/audio/no_lyrics.mp3", title: "No Lyrics" },
    options: {
      forcedAlignOnly: true,
      sttEngine: "gemini",
      geminiApiKey: "secret-key",
      lrclibPreLookup: false
    }
  });
  assert.equal(skippedRes.ok, false);
  assert.equal(skippedRes.skipped, true);
  assert.equal(skippedRes.reason, "no_plain_lyrics");
  assert.equal(startCalled, 0);
  assert.equal(geminiCalled, 0);

  const okRes = await ipcMain.invoke(IPC_CHANNELS.TRANSCRIPTION_START, {
    track: { path: "/audio/with_lyrics.mp3", title: "With Lyrics" },
    options: {
      forcedAlignOnly: true,
      sttEngine: "gemini",
      geminiApiKey: "secret-key",
      alignLyricsLines: ["line 1"]
    }
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.source, "forced_align");
  assert.equal(startCalled, 1);
  assert.equal(geminiCalled, 0);
  assert.equal("forcedAlignOnly" in capturedOpts, false);
  assert.deepEqual(capturedOpts.alignLyricsLines, ["line 1"]);
});

test("IPC security boundaries reject traversal modelId, non-audio embed paths, and unknown playback commands", async () => {
  let deleteCalled = 0;
  let downloadCalled = 0;
  let embedCalled = 0;

  const { ipcMain, mainWindow, floatingWindow } = createHarness({
    modelManager: {
      listModels: async () => [],
      isSupportedModelId: (id) => ["tiny", "base", "small", "large-v3-turbo"].includes(id),
      downloadModel: async () => { downloadCalled += 1; return { ok: true }; },
      cancelDownload: () => ({ ok: true }),
      deleteModel: async () => { deleteCalled += 1; return { ok: true }; }
    },
    lyricsTagger: {
      embedLyricsToAudio: async () => { embedCalled += 1; return { ok: true }; }
    }
  });

  assert.deepEqual(await ipcMain.invoke(IPC_CHANNELS.MODELS_DELETE, "..\\..\\Desktop\\x"), { ok: false, error: "invalid_model_id" });
  assert.deepEqual(await ipcMain.invoke(IPC_CHANNELS.MODELS_DOWNLOAD, "org/evil"), { ok: false, error: "invalid_model_id" });
  assert.equal(deleteCalled, 0);
  assert.equal(downloadCalled, 0);

  assert.deepEqual(
    await ipcMain.invoke(IPC_CHANNELS.LYRICS_EMBED_TO_FILE, {
      trackPath: "/tmp/evil.exe",
      lyrics: [{ start: 0, end: 1, text: "hi" }]
    }),
    { ok: false, error: "unsupported_audio_format" }
  );
  assert.equal(embedCalled, 0);

  ipcMain.emitOn(IPC_CHANNELS.PLAYBACK_COMMAND, "arbitrary-cmd");
  assert.equal(mainWindow.sent.length, 0);
  ipcMain.emitOn(IPC_CHANNELS.PLAYBACK_COMMAND, "toggle-play");
  assert.equal(mainWindow.sent.length, 1);

  ipcMain.emitOn(IPC_CHANNELS.FLOATING_SET_IGNORE_MOUSE, "not-bool", { forward: true });
  assert.equal(floatingWindow.ignoreMouseCalls.length, 0);
});

test("Batch C stability: shutdownAll, lazy floating hide, relocate syncReviewed, and transcription-ipc leak guards", async () => {
  let modelCancelled = 0;
  let cudaCancelled = 0;
  let vocalCancelled = 0;
  let floatingCreated = 0;
  const savedRelocates = [];

  const { ipcMain, controls } = createHarness({
    windowManager: {
      getMainWindow: () => createMockWindow(),
      getFloatingWindow: () => null,
      createFloatingWindow: async () => {
        floatingCreated += 1;
        return createMockWindow();
      },
      applyVisualsToFloating: () => {}
    },
    modelManager: {
      listModels: async () => [],
      downloadModel: async () => ({ ok: true }),
      cancelDownload: () => { modelCancelled += 1; return { ok: true }; },
      deleteModel: async () => ({ ok: true })
    },
    cudaManager: {
      getCudaStatus: async () => ({ installed: false }),
      downloadCudaPack: async () => ({ ok: true }),
      cancelCudaDownload: () => { cudaCancelled += 1; return { ok: true }; },
      deleteCudaPack: async () => ({ ok: true })
    },
    vocalModelManager: {
      getVocalModelStatus: async () => ({ installed: false }),
      downloadVocalModel: async () => ({ ok: true }),
      cancelVocalModelDownload: () => { vocalCancelled += 1; return { ok: true }; },
      deleteVocalModel: async () => ({ ok: true })
    },
    dialog: {
      showOpenDialog: async () => ({ canceled: false, filePaths: ["/new/song.mp3"] }),
      showSaveDialog: async () => ({ canceled: true, filePath: null })
    },
    fs: {
      stat: async (p) => {
        if (p.includes("locked")) {
          const err = new Error("EACCES");
          err.code = "EACCES";
          throw err;
        }
        return { size: 100, mtimeMs: 1 };
      }
    },
    cacheManager: {
      getTrackCacheKey: () => "new-key",
      loadLyricsCache: async (t) => (
        t.cacheKey === "old-key"
          ? { lyrics: [{ start: 1, end: 2, text: "A" }], syncReviewed: true, metadata: { source: "forced_align" } }
          : null
      ),
      saveLyricsCache: async (payload) => { savedRelocates.push(payload); return { ok: true }; },
      getLyricsCacheStatuses: async () => ({}),
      deleteTrackCache: async () => ({ ok: true }),
      clearLyricsCache: async () => ({ ok: true })
    },
    startTranscription: () => {
      throw new Error("sync_spawn_boom");
    }
  });

  // 1) shutdownAll cancels all active downloads
  controls.shutdownAll();
  assert.equal(modelCancelled, 1);
  assert.equal(cudaCancelled, 1);
  assert.equal(vocalCancelled, 1);

  // 2) FLOATING_TOGGLE(false) does not create a hidden window when none exists
  assert.equal(await ipcMain.invoke(IPC_CHANNELS.FLOATING_TOGGLE, false), false);
  assert.equal(floatingCreated, 0);

  // 3) TRACK_RELOCATE preserves syncReviewed
  const relocateRes = await ipcMain.invoke(IPC_CHANNELS.TRACK_RELOCATE, {
    path: "/old/song.mp3",
    cacheKey: "old-key"
  });
  assert.equal(relocateRes.ok, true);
  assert.equal(savedRelocates[0].syncReviewed, true);

  // 4) Non-ENOENT stat failure returns error instead of proceeding
  const statFailRes = await ipcMain.invoke(IPC_CHANNELS.TRANSCRIPTION_START, {
    track: { path: "/audio/locked.mp3" },
    options: {}
  });
  assert.equal(statFailRes.ok, false);
  assert.equal(statFailRes.errorCode, "EACCES");

  // 5) Synchronous startTranscription throw resolves cleanly without leaking activeTranscriptionJob
  const boomRes = await ipcMain.invoke(IPC_CHANNELS.TRANSCRIPTION_START, {
    track: { path: "/audio/ok.mp3" },
    options: { lrclibPreLookup: false }
  });
  assert.equal(boomRes.ok, false);
  assert.match(boomRes.error, /sync_spawn_boom/);
});
