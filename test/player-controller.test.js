const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  PlayerController,
  VOLUME_STORAGE_KEY,
  DEFAULT_VOLUME
} = require("../src/renderer/modules/player-controller");

function createFakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, val) => map.set(key, String(val))
  };
}

function createFakeElement(props = {}) {
  const listeners = new Map();
  const classes = new Set();
  const propsStyle = {};
  return {
    disabled: false,
    title: "",
    innerHTML: "",
    textContent: "",
    value: "0.85",
    max: "1000",
    ...props,
    style: {
      setProperty: (k, v) => {
        propsStyle[k] = v;
      },
      getProperty: (k) => propsStyle[k]
    },
    classList: {
      toggle: (name, force) => {
        if (force === undefined) {
          if (classes.has(name)) {
            classes.delete(name);
            return false;
          }
          classes.add(name);
          return true;
        }
        if (force) classes.add(name);
        else classes.delete(name);
        return Boolean(force);
      },
      contains: (name) => classes.has(name)
    },
    addEventListener: (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    emit: (type) => {
      for (const fn of listeners.get(type) || []) fn();
    }
  };
}

function createFakePlayerDoc({ volumeBarValue = "0.85" } = {}) {
  const elements = {
    "#audio": createFakeElement({ volume: 1, currentTime: 0, duration: 0, paused: true }),
    "#playButton": createFakeElement(),
    "#prevButton": createFakeElement(),
    "#nextButton": createFakeElement(),
    "#seekBar": createFakeElement({ value: "0", max: "1000" }),
    "#volumeBar": createFakeElement({ value: volumeBarValue }),
    "#volumeIcon": createFakeElement(),
    "#currentTime": createFakeElement(),
    "#duration": createFakeElement(),
    "#shuffleButton": createFakeElement(),
    "#repeatButton": createFakeElement()
  };

  return {
    elements,
    doc: {
      querySelector: (selector) => elements[selector] || null
    }
  };
}

test("PlayerController restores saved volume on init and falls back safely", () => {
  const { elements, doc } = createFakePlayerDoc();
  const state = { repeatMode: "all" };
  const storage = createFakeStorage({ [VOLUME_STORAGE_KEY]: "0.35" });

  new PlayerController(state, {}, { doc, storage });
  assert.equal(elements["#audio"].volume, 0.35);
  assert.equal(elements["#volumeBar"].value, "0.35");
  assert.equal(state.savedVolume, 0.35);

  const mutedEnv = createFakePlayerDoc();
  const mutedState = { repeatMode: "all" };
  new PlayerController(mutedState, {}, {
    doc: mutedEnv.doc,
    storage: createFakeStorage({ [VOLUME_STORAGE_KEY]: "0" })
  });
  assert.equal(mutedEnv.elements["#audio"].volume, 0);
  assert.equal(mutedEnv.elements["#volumeBar"].value, "0");
  assert.equal(mutedState.savedVolume, DEFAULT_VOLUME);

  const invalidEnv = createFakePlayerDoc();
  const invalidState = { repeatMode: "all" };
  new PlayerController(invalidState, {}, {
    doc: invalidEnv.doc,
    storage: createFakeStorage({ [VOLUME_STORAGE_KEY]: "not-a-number" })
  });
  assert.equal(invalidEnv.elements["#audio"].volume, DEFAULT_VOLUME);
  assert.equal(invalidEnv.elements["#volumeBar"].value, String(DEFAULT_VOLUME));
  assert.equal(invalidState.savedVolume, DEFAULT_VOLUME);
});

test("PlayerController clamps and persists volume on input event and setVolume", () => {
  const { elements, doc } = createFakePlayerDoc();
  const state = { repeatMode: "all" };
  const storage = createFakeStorage();

  const player = new PlayerController(state, {}, { doc, storage });

  elements["#volumeBar"].value = "0.42";
  elements["#volumeBar"].emit("input");
  assert.equal(elements["#audio"].volume, 0.42);
  assert.equal(storage.getItem(VOLUME_STORAGE_KEY), "0.42");
  assert.equal(state.savedVolume, 0.42);

  player.setVolume(1.5);
  assert.equal(elements["#audio"].volume, 1);
  assert.equal(elements["#volumeBar"].value, "1");
  assert.equal(storage.getItem(VOLUME_STORAGE_KEY), "1");
  assert.equal(state.savedVolume, 1);

  player.setVolume(-0.2);
  assert.equal(elements["#audio"].volume, 0);
  assert.equal(elements["#volumeBar"].value, "0");
  assert.equal(storage.getItem(VOLUME_STORAGE_KEY), "0");
  assert.equal(state.savedVolume, 1);
});

test("app.js has no stale mainAnalyzeButton reference and all selector IDs exist in index.html", () => {
  const rootDir = path.resolve(__dirname, "..");
  const appSource = fs.readFileSync(path.join(rootDir, "src", "renderer", "app.js"), "utf8");
  const htmlSource = fs.readFileSync(path.join(rootDir, "src", "renderer", "index.html"), "utf8");

  assert.equal(/\bmainAnalyzeButton\b/.test(appSource), false);

  const selectorMatches = [...appSource.matchAll(/document\.querySelector\(\s*["']#([A-Za-z0-9_-]+)["']\s*\)/g)];
  assert.ok(selectorMatches.length > 0);
  const missingIds = selectorMatches
    .map((m) => m[1])
    .filter((id) => !new RegExp(`id=["']${id}["']`).test(htmlSource));
  assert.deepEqual(missingIds, []);
});
