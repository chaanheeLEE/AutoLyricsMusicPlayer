const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const Module = require("node:module");
const os = require("node:os");
const path = require("node:path");

async function loadSettingsManagerWithTmpUserData() {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "alp-settings-test-"));
  const originalLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === "electron") {
      return {
        app: {
          getPath: () => tmpDir
        }
      };
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    const resolved = require.resolve("../src/main/helpers/settings-manager");
    delete require.cache[resolved];
    return { tmpDir, settingsManager: require("../src/main/helpers/settings-manager") };
  } finally {
    Module._load = originalLoad;
  }
}

const { parseFfmetadata, parseLrc } = require("../src/main/services/lyrics-sources");

test("settings-manager guards null saves, merges default shortcuts deeply, and clamps enums/ranges", async () => {
  const { tmpDir, settingsManager } = await loadSettingsManagerWithTmpUserData();
  try {
    // 1) saveSettings(null) does not throw
    const fromNull = await settingsManager.saveSettings(null);
    assert.equal(fromNull.sttEngine, "whisper");
    assert.equal(fromNull.whisperDevice, "auto");
    assert.equal(fromNull.shortcuts.toggleFloating, "KeyF");

    // 2) Invalid enums and out-of-range numeric values are normalized
    const clamped = await settingsManager.saveSettings({
      sttEngine: "invalid",
      whisperDevice: "tpu",
      floatingOpacity: 5,
      floatingFontSize: 2,
      shortcuts: { togglePlay: "KeyK" }
    });
    assert.equal(clamped.sttEngine, "whisper");
    assert.equal(clamped.whisperDevice, "auto");
    assert.equal(clamped.floatingOpacity, 1);
    assert.equal(clamped.floatingFontSize, 10);
    assert.equal(clamped.shortcuts.togglePlay, "KeyK");
    assert.equal(clamped.shortcuts.toggleFloating, "KeyF");

    // 3) loadSettings merges missing shortcut keys from defaults
    await fs.writeFile(
      path.join(tmpDir, "settings.json"),
      JSON.stringify({ theme: "emerald", shortcuts: { togglePlay: "KeyJ" } }),
      "utf8"
    );
    const loaded = await settingsManager.loadSettings();
    assert.equal(loaded.theme, "emerald");
    assert.equal(loaded.shortcuts.togglePlay, "KeyJ");
    assert.equal(loaded.shortcuts.toggleFloating, "KeyF");
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("parseFfmetadata handles escaped trailing backslashes and parseLrc supports 1-digit minutes and colons", () => {
  const meta = parseFfmetadata(
    ";FFMETADATA1\nartist=Band\\\\\ntitle=Next Key\nlyrics=line1\\\nline2\n"
  );
  assert.equal(meta.artist, "Band\\");
  assert.equal(meta.title, "Next Key");
  assert.equal(meta.lyrics, "line1\nline2");

  const parsed = parseLrc("[1:02.50]First\n[01:05:25]Second");
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].start, 62.5);
  assert.equal(parsed[1].start, 65.25);
});

test("media-helper clears FFmpeg timeout on close before disk cache write completes", async () => {
  const { EventEmitter } = require("node:events");
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "alp-media-timeout-test-"));
  const originalLoad = Module._load;
  const originalSetTimeout = global.setTimeout;
  const originalClearTimeout = global.clearTimeout;

  let scheduledTimeoutCb = null;
  let clearedCount = 0;
  let resolveWriteGate;
  const writeGate = new Promise((r) => { resolveWriteGate = r; });

  global.setTimeout = (fn, ms, ...args) => {
    if (ms === 15000) {
      scheduledTimeoutCb = () => fn(...args);
      return { __fakeTimer: true };
    }
    return originalSetTimeout(fn, ms, ...args);
  };
  global.clearTimeout = (id) => {
    if (id && id.__fakeTimer) {
      clearedCount += 1;
      scheduledTimeoutCb = null;
      return;
    }
    return originalClearTimeout(id);
  };

  function createFakeProc(stdoutPayload) {
    const proc = new EventEmitter();
    proc.stdout = new EventEmitter();
    proc.stdout.setEncoding = () => {};
    proc.stderr = new EventEmitter();
    proc.stderr.setEncoding = () => {};
    proc.kill = () => {};
    process.nextTick(() => {
      proc.stdout.emit("data", stdoutPayload);
      proc.emit("close", 0);
    });
    return proc;
  }

  let mode = "metadata";
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === "electron") {
      return { app: { getPath: () => tmpDir } };
    }
    if (request === "node:child_process" || request === "child_process") {
      return {
        spawn: () => (
          mode === "metadata"
            ? createFakeProc(";FFMETADATA1\ntitle=Test Track\nartist=Test Artist\n")
            : createFakeProc(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A]))
        )
      };
    }
    if (request === "node:fs/promises" || request === "fs/promises") {
      return {
        ...fs,
        readFile: async () => { throw new Error("ENOENT"); },
        mkdir: async () => {},
        writeFile: async () => {
          await writeGate;
        }
      };
    }
    if (request === "../services/transcription-worker") {
      return { resolveFfmpeg: () => "ffmpeg" };
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    const resolved = require.resolve("../src/main/helpers/media-helper");
    delete require.cache[resolved];
    const { extractTrackMetadata, extractAlbumArt } = require("../src/main/helpers/media-helper");

    mode = "metadata";
    const metaPromise = extractTrackMetadata("/m/meta-slow-write.mp3", "meta-slow-write");
    await new Promise((r) => setImmediate(r));
    assert.equal(clearedCount >= 1, true, "extractTrackMetadata must clear timeout on close before awaiting disk write");
    assert.equal(scheduledTimeoutCb, null);

    resolveWriteGate();
    const meta = await metaPromise;
    assert.equal(meta.metadataLoaded, true);
    assert.equal(meta.title, "Test Track");

    mode = "art";
    clearedCount = 0;
    const artPromise = extractAlbumArt("/m/art-slow-write.mp3", "art-slow-write");
    await new Promise((r) => setImmediate(r));
    assert.equal(clearedCount >= 1, true, "extractAlbumArt must clear timeout on close before awaiting disk write");
    assert.equal(scheduledTimeoutCb, null);

    const art = await artPromise;
    assert.ok(typeof art === "string" && art.startsWith("data:image/png;base64,"));
  } finally {
    Module._load = originalLoad;
    global.setTimeout = originalSetTimeout;
    global.clearTimeout = originalClearTimeout;
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("cache-manager.getLyricsCacheStatuses keeps ! until all forced-align issue lines are resolved", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "alp-cache-status-test-"));
  const originalLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === "electron") {
      return { app: { getPath: () => tmpDir } };
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    const resolved = require.resolve("../src/main/helpers/cache-manager");
    delete require.cache[resolved];
    const cacheManager = require("../src/main/helpers/cache-manager");

    const partialKey = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const minorKey = "cccccccccccccccccccccccccccccccccccccccc";
    const doneKey = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

    await cacheManager.saveLyricsCache({
      track: { cacheKey: partialKey, path: "/m/partial.mp3", title: "Partial" },
      lyrics: [
        { id: "l1", start: 1, end: 2, text: "OK", confidence: 0.9 },
        { id: "l2", start: 3, end: 4, text: "Fixed", confidence: 0, syncResolved: true },
        { id: "l3", start: 5, end: 6, text: "Still bad", confidence: 0.1 }
      ],
      syncReviewed: false,
      metadata: { source: "forced_align" }
    });

    await cacheManager.saveLyricsCache({
      track: { cacheKey: minorKey, path: "/m/minor.mp3", title: "Minor" },
      lyrics: Array.from({ length: 10 }, (_, idx) => ({
        id: `m${idx + 1}`,
        start: idx * 5 + 1,
        end: idx * 5 + 4,
        text: `Line ${idx + 1}`,
        confidence: idx === 9 ? 0 : 0.9
      })),
      syncReviewed: false,
      metadata: { source: "forced_align" }
    });

    await cacheManager.saveLyricsCache({
      track: { cacheKey: doneKey, path: "/m/done.mp3", title: "Done" },
      lyrics: [
        { id: "l1", start: 1, end: 2, text: "OK", confidence: 0.9 },
        { id: "l2", start: 3, end: 4, text: "Fixed 1", confidence: 0, syncResolved: true },
        { id: "l3", start: 5, end: 6, text: "Fixed 2", confidence: 0.1, syncResolved: true }
      ],
      syncReviewed: false,
      metadata: { source: "forced_align" }
    });

    const statuses = await cacheManager.getLyricsCacheStatuses([partialKey, minorKey, doneKey]);
    assert.deepEqual(statuses[partialKey], {
      kind: "warning",
      label: "!",
      tooltip: "싱크 확인 필요 (미해결 1줄)"
    });
    assert.deepEqual(statuses[minorKey], {
      kind: "minor",
      label: "?",
      tooltip: "일부 줄 확인 필요 (미해결 1줄)"
    });
    assert.deepEqual(statuses[doneKey], {
      kind: "synced",
      label: "Y",
      tooltip: "싱크 완료"
    });
  } finally {
    Module._load = originalLoad;
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("settings-manager.mergeShortcutsWithDefaults preserves legacy user keys and unassigns conflicting new defaults", () => {
  const originalLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === "electron") {
      return { app: { getPath: () => os.tmpdir() } };
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    const resolved = require.resolve("../src/main/helpers/settings-manager");
    delete require.cache[resolved];
    const { mergeShortcutsWithDefaults } = require("../src/main/helpers/settings-manager");

    const merged = mergeShortcutsWithDefaults({
      togglePlay: "KeyW",
      seekBackward: ""
    });
    assert.equal(merged.togglePlay, "KeyW");
    assert.equal(merged.seekBackward, "");
    assert.equal(merged.editPrevLine, "");
    assert.equal(merged.editNextLine, "KeyS");
  } finally {
    Module._load = originalLoad;
  }
});
