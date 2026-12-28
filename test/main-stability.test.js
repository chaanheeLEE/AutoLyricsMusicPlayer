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
