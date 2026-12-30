const test = require("node:test");
const assert = require("node:assert/strict");
const {
  ShellControls,
  DEFAULT_SHORTCUTS,
  shouldIgnoreShortcutTarget,
  resolveShortcutAction,
  computeMutedVolumeToggle
} = require("../src/renderer/modules/shell-controls");

function createFakeClassList(initial = []) {
  const set = new Set(initial);
  return {
    add: (...names) => names.forEach((n) => set.add(n)),
    remove: (...names) => names.forEach((n) => set.delete(n)),
    toggle: (name, force) => {
      if (force === undefined) {
        if (set.has(name)) {
          set.delete(name);
          return false;
        }
        set.add(name);
        return true;
      }
      if (force) set.add(name);
      else set.delete(name);
      return Boolean(force);
    },
    contains: (name) => set.has(name)
  };
}

function createFakeElement(initialClasses = []) {
  const attrs = new Map();
  return {
    classList: createFakeClassList(initialClasses),
    disabled: false,
    title: "",
    innerHTML: "",
    style: {},
    setAttribute: (k, v) => attrs.set(k, String(v)),
    getAttribute: (k) => attrs.get(k) ?? null,
    addEventListener: () => {}
  };
}

test("shouldIgnoreShortcutTarget ignores editable inputs and allows non-text inputs", () => {
  assert.equal(shouldIgnoreShortcutTarget(null), false);
  assert.equal(shouldIgnoreShortcutTarget({ tagName: "BUTTON" }), false);
  assert.equal(shouldIgnoreShortcutTarget({ tagName: "INPUT", type: "range" }), false);
  assert.equal(shouldIgnoreShortcutTarget({ tagName: "INPUT", type: "text" }), true);
  assert.equal(shouldIgnoreShortcutTarget({ tagName: "INPUT", type: "password" }), true);
  assert.equal(shouldIgnoreShortcutTarget({ tagName: "INPUT", type: "number" }), true);
  assert.equal(shouldIgnoreShortcutTarget({ tagName: "INPUT", type: "search" }), true);
  assert.equal(shouldIgnoreShortcutTarget({ tagName: "SELECT" }), true);
  assert.equal(shouldIgnoreShortcutTarget({ tagName: "TEXTAREA" }), true);
  assert.equal(shouldIgnoreShortcutTarget({ tagName: "DIV", isContentEditable: true }), true);

  let toggled = 0;
  const controls = new ShellControls({
    state: { settings: {} },
    player: { togglePlay: () => { toggled += 1; } },
    doc: { activeElement: { tagName: "BUTTON" }, querySelector: () => null }
  });
  controls._handleKeyDown({ code: "Space", ctrlKey: true, preventDefault: () => {} });
  controls._handleKeyDown({ code: "Space", metaKey: true, preventDefault: () => {} });
  controls._handleKeyDown({ code: "Space", altKey: true, preventDefault: () => {} });
  assert.equal(toggled, 0);
  controls._handleKeyDown({ code: "Space", preventDefault: () => {} });
  assert.equal(toggled, 1);
});

test("resolveShortcutAction maps default and custom shortcut key codes", () => {
  assert.equal(resolveShortcutAction("Space", DEFAULT_SHORTCUTS), "togglePlay");
  assert.equal(resolveShortcutAction("KeyF", DEFAULT_SHORTCUTS), "toggleFloating");
  assert.equal(resolveShortcutAction("KeyZ", DEFAULT_SHORTCUTS), null);
  assert.equal(
    resolveShortcutAction("KeyK", { ...DEFAULT_SHORTCUTS, togglePlay: "KeyK" }),
    "togglePlay"
  );
});

test("computeMutedVolumeToggle stores previous volume on mute and restores on unmute", () => {
  assert.deepEqual(computeMutedVolumeToggle(0.6, undefined), {
    nextVolume: 0,
    savedVolume: 0.6
  });
  assert.deepEqual(computeMutedVolumeToggle(0, 0.42), {
    nextVolume: 0.42,
    savedVolume: 0.42
  });
  assert.deepEqual(computeMutedVolumeToggle(0, undefined), {
    nextVolume: 0.85,
    savedVolume: 0.85
  });
});

test("ShellControls switchView and setQueueDrawerOpen update view/drawer classes and ARIA state", () => {
  const elements = {
    "#nowPlayingView": createFakeElement(["active"]),
    "#lyricsEditView": createFakeElement(),
    "#libraryView": createFakeElement(),
    "#navNowPlayingBtn": createFakeElement(["active"]),
    "#navLibraryBtn": createFakeElement(),
    "#queueDrawer": createFakeElement(),
    "#queueToggleButton": createFakeElement(),
    "#floatingButton": createFakeElement()
  };

  const calls = [];
  const state = { editMode: true, floatingVisible: false, settings: {}, playlist: [] };
  const controls = new ShellControls({
    state,
    player: {},
    lyricsViewer: {
      render: () => calls.push("render"),
      renderEditView: () => calls.push("renderEditView")
    },
    playlist: {
      renderLibraryTable: () => calls.push("renderLibraryTable")
    },
    callbacks: {
      onEnterEditView: () => calls.push("onEnterEditView")
    },
    doc: {
      querySelector: (selector) => elements[selector] || null,
      addEventListener: () => {}
    },
    win: {},
    api: {},
    storage: { setItem: () => {} }
  });

  controls.switchView("library");
  assert.equal(elements["#libraryView"].classList.contains("active"), true);
  assert.equal(elements["#nowPlayingView"].classList.contains("active"), false);
  assert.equal(elements["#navLibraryBtn"].classList.contains("active"), true);
  assert.equal(elements["#navNowPlayingBtn"].classList.contains("active"), false);
  assert.equal(state.editMode, false);
  assert.deepEqual(calls, ["renderLibraryTable"]);

  controls.switchView("lyrics-edit");
  assert.equal(elements["#lyricsEditView"].classList.contains("active"), true);
  assert.deepEqual(calls, ["renderLibraryTable", "onEnterEditView", "renderEditView"]);

  controls.switchView("now-playing");
  assert.equal(elements["#nowPlayingView"].classList.contains("active"), true);
  assert.equal(elements["#navNowPlayingBtn"].classList.contains("active"), true);
  assert.equal(calls.at(-1), "render");

  controls.setQueueDrawerOpen(true);
  assert.equal(elements["#queueDrawer"].classList.contains("open"), true);
  assert.equal(elements["#queueToggleButton"].classList.contains("active"), true);
  assert.equal(elements["#queueToggleButton"].getAttribute("aria-pressed"), "true");

  controls.setQueueDrawerOpen(false);
  assert.equal(elements["#queueDrawer"].classList.contains("open"), false);
  assert.equal(elements["#queueToggleButton"].getAttribute("aria-pressed"), "false");
});

test("ShellControls handlePlaybackCommand dispatches player controls and closes active floating window", async () => {
  const playerCalls = [];
  const stored = new Map();
  const state = { floatingVisible: true, settings: {}, playlist: [] };
  const controls = new ShellControls({
    state,
    player: {
      togglePlay: () => playerCalls.push("togglePlay"),
      prev: () => playerCalls.push("prev"),
      next: () => playerCalls.push("next"),
      getCurrentTime: () => 12.5,
      isPlaying: () => true
    },
    lyricsViewer: {
      updateActive: (t, p) => playerCalls.push(`updateActive:${t}:${p}`)
    },
    playlist: {},
    doc: {
      querySelector: () => createFakeElement(),
      addEventListener: () => {}
    },
    win: {},
    api: {
      toggleFloating: async (nextVisible) => {
        playerCalls.push(`toggleFloating:${nextVisible}`);
        return nextVisible;
      }
    },
    storage: {
      setItem: (k, v) => stored.set(k, v)
    }
  });

  controls.handlePlaybackCommand("toggle-play");
  controls.handlePlaybackCommand("prev-track");
  controls.handlePlaybackCommand("next-track");
  controls.handlePlaybackCommand("close-floating");
  await new Promise((r) => setTimeout(r, 0));

  assert.deepEqual(playerCalls, [
    "togglePlay",
    "prev",
    "next",
    "toggleFloating:false",
    "updateActive:12.5:true"
  ]);
  assert.equal(state.floatingVisible, false);
  assert.equal(stored.get("floating_visible"), "false");
});

test("ShellControls syncs exportDropdownBtn aria-expanded with menu visibility", () => {
  const docListeners = new Map();
  const makeInteractiveEl = () => {
    const el = createFakeElement();
    const listeners = new Map();
    el.addEventListener = (type, fn) => listeners.set(type, fn);
    el.click = (event = { stopPropagation: () => {}, target: null }) => listeners.get("click")?.(event);
    return el;
  };

  const exportBtn = makeInteractiveEl();
  exportBtn.setAttribute("aria-expanded", "false");
  const exportMenu = makeInteractiveEl();
  const elements = {
    "#exportDropdownBtn": exportBtn,
    "#exportDropdownMenu": exportMenu
  };

  const controls = new ShellControls({
    state: { settings: {}, playlist: [] },
    player: {},
    doc: {
      querySelector: (selector) => elements[selector] || null,
      addEventListener: (type, fn) => docListeners.set(type, fn)
    },
    win: {},
    api: {},
    storage: { setItem: () => {} }
  });
  controls.init();

  exportBtn.click();
  assert.equal(exportMenu.classList.contains("show"), true);
  assert.equal(exportBtn.getAttribute("aria-expanded"), "true");

  // Menu item click closes and resets aria-expanded
  exportMenu.click();
  assert.equal(exportMenu.classList.contains("show"), false);
  assert.equal(exportBtn.getAttribute("aria-expanded"), "false");

  // Reopen then click outside closes and resets aria-expanded
  exportBtn.click();
  assert.equal(exportBtn.getAttribute("aria-expanded"), "true");
  docListeners.get("click")?.({ target: { closest: () => null } });
  assert.equal(exportMenu.classList.contains("show"), false);
  assert.equal(exportBtn.getAttribute("aria-expanded"), "false");
});

test("ShellControls routes WASD+QER and Ctrl+Z/Y/A/Delete edit shortcuts only in editMode and respects cleared keys", () => {
  const calls = [];
  const state = {
    editMode: false,
    settings: {
      shortcuts: {
        ...DEFAULT_SHORTCUTS,
        editSyncDec5: "" // explicitly cleared
      }
    },
    playlist: []
  };
  const doc = {
    activeElement: { tagName: "BUTTON" },
    querySelector: () => null
  };
  const controls = new ShellControls({
    state,
    player: { togglePlay: () => calls.push("togglePlay") },
    lyricsViewer: {
      moveEditSelection: (dir, opts) => calls.push(`move:${dir}:${Boolean(opts?.extend)}`),
      adjustSelectedLine: (delta) => calls.push(`adjust:${delta}`),
      syncSelectedLineWithAudio: () => calls.push("syncCurrent"),
      undo: () => calls.push("undo"),
      redo: () => calls.push("redo"),
      selectAllEditLines: () => calls.push("selectAll"),
      deleteSelectedLines: () => calls.push("delete")
    },
    doc
  });

  const fire = (code, extra = {}) => controls._handleKeyDown({ code, preventDefault: () => {}, ...extra });

  // Outside editMode, edit shortcuts must be ignored
  fire("KeyW");
  fire("KeyA");
  fire("KeyR");
  fire("KeyZ", { ctrlKey: true });
  fire("Delete");
  assert.deepEqual(calls, []);

  // Inside editMode
  state.editMode = true;
  fire("KeyW");
  fire("KeyS", { shiftKey: true });
  fire("KeyA");
  fire("KeyD");
  fire("KeyQ"); // cleared -> ignored
  fire("KeyE");
  fire("KeyR");
  fire("Space"); // playback shortcut still works inside editMode
  fire("KeyZ", { ctrlKey: true });
  fire("KeyZ", { ctrlKey: true, shiftKey: true });
  fire("KeyY", { ctrlKey: true });
  fire("KeyA", { ctrlKey: true });
  fire("Delete");

  assert.deepEqual(calls, [
    "move:-1:false",
    "move:1:true",
    "adjust:-0.1",
    "adjust:0.1",
    "adjust:0.5",
    "syncCurrent",
    "togglePlay",
    "undo",
    "redo",
    "redo",
    "selectAll",
    "delete"
  ]);

  // While typing inside text input, edit shortcuts must not be intercepted
  calls.length = 0;
  doc.activeElement = { tagName: "INPUT", type: "text" };
  fire("KeyW");
  fire("KeyZ", { ctrlKey: true });
  fire("Delete");
  assert.deepEqual(calls, []);

  // While a native dialog is open, shortcuts must not fire
  doc.activeElement = { tagName: "BUTTON" };
  doc.querySelector = (sel) => (sel === "dialog[open]" ? { open: true } : null);
  fire("KeyA");
  fire("Space");
  assert.deepEqual(calls, []);

  // Legacy user binding on Delete takes precedence over fixed editor Delete
  doc.querySelector = () => null;
  state.settings.shortcuts = { ...DEFAULT_SHORTCUTS, togglePlay: "Delete" };
  fire("Delete");
  assert.deepEqual(calls, ["togglePlay"]);
});
