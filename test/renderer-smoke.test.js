const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  analyzeScript,
  checkRendererGlobals
} = require("../scripts/check-renderer-globals");
const {
  ONBOARDING_MODEL_PRESETS,
  describeOnboardingSelection
} = require("../src/renderer/modules/onboarding-manager");

const ROOT_DIR = path.resolve(__dirname, "..");

function createVirtualElement(id = "", initial = {}) {
  const attrs = new Map();
  const classes = new Set();
  const listeners = new Map();
  const styleProps = new Map();
  const childMap = new Map();

  const style = new Proxy(
    {
      display: "",
      width: "",
      setProperty: (k, v) => styleProps.set(k, String(v)),
      removeProperty: (k) => styleProps.delete(k),
      getPropertyValue: (k) => styleProps.get(k) || ""
    },
    {
      set(target, prop, value) {
        target[prop] = value;
        return true;
      }
    }
  );

  const el = {
    id,
    tagName: "DIV",
    disabled: false,
    checked: false,
    hidden: false,
    value: "",
    max: "1000",
    src: "",
    textContent: "",
    innerHTML: "",
    title: "",
    clientWidth: 240,
    scrollWidth: 100,
    options: [],
    selectedIndex: 0,
    dataset: {},
    style,
    className: "",
    parentElement: null,
    classList: {
      add: (...names) => names.forEach((n) => classes.add(n)),
      remove: (...names) => names.forEach((n) => classes.delete(n)),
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
    setAttribute: (k, v) => attrs.set(k, String(v)),
    getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
    addEventListener: (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener: (type, fn) => {
      const list = listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx !== -1) list.splice(idx, 1);
    },
    dispatchEvent: (eventObj = {}) => {
      const ev = {
        type: eventObj.type || "click",
        target: eventObj.target || el,
        stopPropagation: () => {},
        preventDefault: () => {},
        ...eventObj
      };
      for (const fn of listeners.get(ev.type) || []) {
        fn(ev);
      }
    },
    click: () => el.dispatchEvent({ type: "click" }),
    focus: () => {},
    showModal: () => {},
    close: () => {},
    scrollIntoView: () => {},
    querySelector: (sel) => childMap.get(sel) || null,
    querySelectorAll: () => [],
    appendChild: () => {},
    closest: (sel) => {
      if (sel.startsWith("#") && id === sel.slice(1)) return el;
      if (el.parentElement) return el.parentElement.closest(sel);
      return null;
    },
    _registerChild: (sel, child) => childMap.set(sel, child),
    ...initial
  };

  return el;
}

function bootRendererApp({ localStorageSeed = {}, settingsOverride = {}, cachedByKey = {}, isDevMode = false } = {}) {
  const htmlPath = path.join(ROOT_DIR, "src", "renderer", "index.html");
  const html = fs.readFileSync(htmlPath, "utf8");

  // Parse all IDs and `<script src="...">` order directly from index.html
  const idMatches = [...html.matchAll(/\bid=["']([A-Za-z0-9_-]+)["']/g)].map((m) => m[1]);
  const elementsById = new Map();
  for (const id of idMatches) {
    elementsById.set(id, createVirtualElement(id));
  }

  // Parse shortcut capture buttons (`class="shortcut-capture-btn"` + `data-action="..."`)
  const shortcutCaptureBtns = [];
  for (const m of html.matchAll(/<button\b[^>]*class=["'][^"']*shortcut-capture-btn[^"']*["'][^>]*>/gi)) {
    const tag = m[0];
    const idMatch = tag.match(/\bid=["']([^"']+)["']/i);
    const actionMatch = tag.match(/\bdata-action=["']([^"']+)["']/i);
    const el = idMatch ? elementsById.get(idMatch[1]) : null;
    if (el) {
      el.classList.add("shortcut-capture-btn");
      if (actionMatch) el.dataset.action = actionMatch[1];
      shortcutCaptureBtns.push(el);
    }
  }

  // Known special element defaults matching index.html
  const volumeBar = elementsById.get("volumeBar");
  volumeBar.value = "0.85";
  const seekBar = elementsById.get("seekBar");
  seekBar.value = "0";
  seekBar.max = "1000";

  const audioEl = elementsById.get("audio");
  Object.assign(audioEl, {
    volume: 1,
    currentTime: 0,
    duration: 180,
    playbackRate: 1,
    paused: true,
    src: "",
    play: async () => {},
    pause: () => {}
  });

  const trackTitle = elementsById.get("trackTitle");
  trackTitle._registerChild("span", createVirtualElement("", { scrollWidth: 120 }));

  for (const toggleId of ["mainVocalIsolationToggle", "editVocalIsolationToggle"]) {
    elementsById.get(toggleId)?._registerChild(".vocal-chip-label", createVirtualElement());
  }
  elementsById.get("settingVocalIsolation")?._registerChild(
    'option[value="on"]',
    createVirtualElement("", { disabled: false, textContent: "사용" })
  );

  // Parent linkage for `#mainAiMoreWrap` outside-click checks
  const moreWrap = elementsById.get("mainAiMoreWrap");
  const moreBtn = elementsById.get("mainAiMoreBtn");
  const moreMenu = elementsById.get("mainAiMoreMenu");
  if (moreBtn) moreBtn.parentElement = moreWrap;
  if (moreMenu) moreMenu.parentElement = moreWrap;

  const docListeners = new Map();
  const winListeners = new Map();

  const doc = {
    documentElement: createVirtualElement("html", { dataset: {} }),
    activeElement: null,
    querySelector: (selector) => {
      if (selector.startsWith("#")) {
        return elementsById.get(selector.slice(1)) || null;
      }
      if (selector === ".shortcut-capture-btn.capturing") {
        return shortcutCaptureBtns.find((b) => b.classList.contains("capturing")) || null;
      }
      const actionSelMatch = selector.match(/^\.shortcut-capture-btn\[data-action="([^"]+)"\]$/);
      if (actionSelMatch) {
        return shortcutCaptureBtns.find((b) => b.dataset.action === actionSelMatch[1]) || null;
      }
      return null;
    },
    querySelectorAll: (selector) => {
      if (selector === ".shortcut-capture-btn") {
        return shortcutCaptureBtns;
      }
      return [];
    },
    createElement: (tag) => createVirtualElement("", { tagName: String(tag || "div").toUpperCase() }),
    addEventListener: (type, fn) => {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    }
  };

  const storageMap = new Map(Object.entries(localStorageSeed));
  const localStorage = {
    getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: (k) => storageMap.delete(k)
  };

  const ipcCalls = {
    loadCachedLyrics: [],
    saveCachedLyrics: [],
    deleteTrackCache: [],
    toggleFloating: [],
    checkTrackExists: [],
    previewFloatingVisuals: [],
    startTranscription: []
  };

  const settings = {
    theme: "lyra",
    model: "small",
    whisperDevice: "auto",
    geminiModel: "gemini-3.5-flash-lite",
    language: null,
    geminiApiKey: "",
    autoAnalyzeMode: "off",
    lrclibPreLookup: true,
    vocalIsolation: false,
    firstRunCompleted: true,
    shortcuts: {},
    ...settingsOverride
  };

  const lyricsPlayer = {
    isDevMode,
    openTrack: async () => [],
    getTrackAlbumArt: async () => null,
    getTrackMetadata: async () => null,
    prefetchTrack: async () => {},
    checkTrackExists: async (filePath) => {
      ipcCalls.checkTrackExists.push(filePath);
      return true;
    },
    relocateTrack: async () => null,
    loadCachedLyrics: async (track) => {
      ipcCalls.loadCachedLyrics.push(track?.cacheKey || track?.path);
      return cachedByKey[track?.cacheKey] ?? null;
    },
    saveCachedLyrics: async (payload) => {
      ipcCalls.saveCachedLyrics.push(payload);
      return { ok: true };
    },
    deleteTrackCache: async (track) => {
      ipcCalls.deleteTrackCache.push(track?.cacheKey || track?.path);
      return { ok: true };
    },
    exportLyrics: async () => ({ ok: true }),
    embedLyricsToFile: async () => ({ ok: true }),
    toggleFloating: async (next) => {
      ipcCalls.toggleFloating.push(Boolean(next));
      return Boolean(next);
    },
    updateFloatingLine: () => {},
    setFloatingLocked: () => {},
    setIgnoreMouseEvents: () => {},
    sendPlaybackCommand: () => {},
    onFloatingClosed: () => {},
    onFloatingLine: () => {},
    onFloatingLocked: () => {},
    onPlaybackCommand: () => {},
    onApplyVisuals: () => {},
    previewFloatingVisuals: (next) => {
      ipcCalls.previewFloatingVisuals.push(next);
    },
    startTranscription: async (track, options) => {
      ipcCalls.startTranscription.push({ track, options });
      return { ok: false, cancelled: true };
    },
    cancelTranscription: async () => {},
    onTranscriptionProgress: () => {},
    loadSettings: async () => ({ ...settings }),
    saveSettings: async (next) => next,
    clearCache: async () => ({ ok: true }),
    getAppDataPath: async () => "C:\\temp\\alp-test",
    alignLyrics: async () => ({ ok: false, cancelled: true }),
    listModels: async () => ({
      models: [{ id: "small", name: "Small", downloaded: true, diskSizeFormatted: "480 MB", size: "480 MB", desc: "Balanced" }],
      totalDiskSizeFormatted: "480 MB"
    }),
    downloadModel: async () => {},
    cancelModelDownload: async () => {},
    deleteModel: async () => ({ ok: true }),
    onModelDownloadProgress: () => {},
    removeModelDownloadProgressListener: () => {},
    checkCudaStatus: async () => ({ available: false, installed: false }),
    downloadCudaPack: async () => {},
    cancelCudaDownload: async () => {},
    deleteCudaPack: async () => {},
    onCudaDownloadProgress: () => {},
    removeCudaDownloadProgressListener: () => {},
    getVocalModelStatus: async () => ({ installed: false }),
    downloadVocalModel: async () => {},
    cancelVocalModelDownload: async () => {},
    deleteVocalModel: async () => {},
    onVocalModelDownloadProgress: () => {},
    removeVocalModelDownloadProgressListener: () => {},
    minimizeWindow: async () => {},
    toggleMaximizeWindow: async () => {},
    closeWindow: async () => {},
    onWindowMaximizedChanged: () => {}
  };

  class FakeMediaMetadata {
    constructor(data) {
      Object.assign(this, data);
    }
  }

  const windowObj = {
    lyricsPlayer,
    addEventListener: (type, fn) => {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    MediaMetadata: FakeMediaMetadata,
    setTimeout,
    clearTimeout,
    console
  };
  windowObj.window = windowObj;
  windowObj.document = doc;
  windowObj.localStorage = localStorage;
  windowObj.navigator = {
    mediaSession: {
      playbackState: "none",
      metadata: null,
      setActionHandler: () => {},
      setPositionState: () => {}
    }
  };
  windowObj.alert = () => {};
  windowObj.confirm = () => true;
  windowObj.prompt = () => "";
  windowObj.getComputedStyle = () => ({ getPropertyValue: () => "" });

  const context = vm.createContext(windowObj);

  // Execute scripts in exact index.html order
  const scriptSrcs = [...html.matchAll(/<script\s+[^>]*src=["']([^"']+)["'][^>]*>/gi)].map((m) => m[1]);
  assert.ok(scriptSrcs.length >= 12);
  for (const relSrc of scriptSrcs) {
    const absPath = path.resolve(path.dirname(htmlPath), relSrc);
    const code = fs.readFileSync(absPath, "utf8");
    vm.runInContext(code, context, { filename: relSrc });
  }

  return { context, elementsById, doc, docListeners, localStorage, ipcCalls };
}

test("renderer smoke: real app.js boots, restores volume & cached lyrics, activates floating button, and handles menu actions", async () => {
  const playlist = [
    {
      cacheKey: "trk-synced",
      path: "C:\\music\\song1.mp3",
      url: "file:///C:/music/song1.mp3",
      title: "First Track",
      artist: "Tester",
      duration: 180,
      metadataLoaded: true,
      albumArt: "data:image/png;base64,AA=="
    },
    {
      cacheKey: "trk-empty",
      path: "C:\\music\\song2.mp3",
      url: "file:///C:/music/song2.mp3",
      title: "Second Track",
      artist: "Tester",
      duration: 200,
      metadataLoaded: true,
      albumArt: "data:image/png;base64,BB=="
    }
  ];

  const booted = bootRendererApp({
    localStorageSeed: {
      playlist: JSON.stringify(playlist),
      playlist_index: "0",
      player_volume: "0.42",
      theme: "emerald"
    },
    cachedByKey: {
      "trk-synced": {
        lyrics: [
          { id: "align_001", start: 1, end: 4, text: "First line", confidence: 0.9 },
          { id: "align_002", start: 5, end: 8, text: "Second line", confidence: 0.85 }
        ],
        syncOffset: 0,
        embeddedPlainLyrics: ["First line", "Second line"],
        plainLyricsSource: "lrclib_cached",
        metadata: { source: "forced_align" }
      },
      "trk-empty": null
    }
  });

  // Allow startup async IIFE & initial selectPlaylistItem microtasks/timers to settle
  await new Promise((resolve) => setTimeout(resolve, 60));

  const { context, elementsById, localStorage, ipcCalls } = booted;

  // 1. Volume persisted from localStorage
  assert.equal(elementsById.get("audio").volume, 0.42);
  assert.equal(elementsById.get("volumeBar").value, "0.42");

  // 2. Startup IIFE reached selectPlaylistItem & loadCachedLyrics (previously blocked by ReferenceError)
  assert.deepEqual(ipcCalls.loadCachedLyrics, ["trk-synced"]);
  assert.equal(elementsById.get("trackStatusBadge").textContent, "싱크 완료 (2줄)");
  assert.equal(elementsById.get("mainAnalysisActions").style.display, "none");
  assert.equal(elementsById.get("mainAiMoreWrap").style.display, "");

  // 3. Floating button enabled and toggles cleanly
  const floatingBtn = elementsById.get("floatingButton");
  assert.equal(floatingBtn.disabled, false);
  floatingBtn.click();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(ipcCalls.toggleFloating, [true]);
  assert.equal(localStorage.getItem("floating_visible"), "true");
  assert.equal(floatingBtn.classList.contains("active"), true);

  // 4. Switch to second track without lyrics -> CTA + inline input + More menu toggle work
  await vm.runInContext("trackController.selectPlaylistItem(1, false);", context);
  assert.deepEqual(ipcCalls.loadCachedLyrics, ["trk-synced", "trk-empty"]);
  assert.equal(elementsById.get("trackStatusBadge").textContent, "가사 없음");
  assert.equal(elementsById.get("mainAnalysisActions").style.display, "");
  assert.equal(elementsById.get("mainPrimaryCtaBtn").textContent, "가사 자동 생성");
  assert.equal(elementsById.get("mainPlainLyricsButton").style.display, "");
  assert.equal(elementsById.get("mainAiMoreWrap").style.display, "");

  elementsById.get("mainAiMoreBtn").click();
  assert.equal(elementsById.get("mainAiMoreMenu").classList.contains("show"), true);
  assert.equal(elementsById.get("alignButton").style.display, "none");
  assert.equal(elementsById.get("mainAlignButton").style.display, "none");
  assert.equal(elementsById.get("menuFallbackSttAlignBtn").style.display, "none");
});

test("static no-undef checker passes cleanly on renderer and catches undeclared references without false positives", () => {
  const realResult = checkRendererGlobals(ROOT_DIR);
  assert.equal(realResult.checkedFiles.length >= 14, true);
  assert.deepEqual(realResult.errors, []);

  // Intentional regression matching the past mainAnalyzeButton ReferenceError
  const regression = analyzeScript(`
    const mainPrimaryCtaBtn = document.querySelector("#mainPrimaryCtaBtn");
    function setControlsEnabled(enabled) {
      if (mainPrimaryCtaBtn) mainPrimaryCtaBtn.disabled = !enabled;
      if (mainAnalyzeButton) mainAnalyzeButton.disabled = !enabled;
    }
  `);
  assert.equal(regression.undeclared.length, 2);
  assert.equal(regression.undeclared[0].name, "mainAnalyzeButton");
  assert.equal(regression.undeclared[0].line, 5);

  // Valid JS constructs should never trigger false positives
  const validComplex = analyzeScript(`
    const obj = { secretKey: 1, shorthandMethod(a, b = a + 1) { return b; } };
    const { secretKey: localAlias = 42, missing = Math.max(1, 2) } = obj;
    if (typeof optionalMissingGlobal !== "undefined") {
      console.log(localAlias, missing, obj.unknownProp?.deepKey);
    }
    const tpl = \`hello \${localAlias + missing}\`;
    try {
      [1, 2].forEach((n) => Math.abs(n));
    } catch (err) {
      console.error(err, tpl);
    }
  `);
  assert.deepEqual(validComplex.undeclared, []);
});

test("describeOnboardingSelection maps presets, install state, cloud notice, and CTA labels consistently", () => {
  assert.deepEqual(Object.keys(ONBOARDING_MODEL_PRESETS), ["small", "base", "large-v3-turbo", "gemini"]);

  const recUnknown = describeOnboardingSelection("small", {});
  assert.equal(recUnknown.title, "Whisper Small");
  assert.equal(recUnknown.statusText, "상태 확인 중…");
  assert.equal(recUnknown.confirmLabel, "추천 모델 설치 후 시작");
  assert.equal(recUnknown.showCloudNotice, false);

  const recMissing = describeOnboardingSelection("small", { small: false });
  assert.equal(recMissing.statusText, "미설치");
  assert.equal(recMissing.confirmLabel, "추천 모델 설치 후 시작");

  const recInstalled = describeOnboardingSelection("small", { small: true });
  assert.equal(recInstalled.statusText, "설치됨");
  assert.equal(recInstalled.confirmLabel, "이 설정으로 시작");

  const baseMissing = describeOnboardingSelection("base", { base: false });
  assert.equal(baseMissing.confirmLabel, "선택한 모델 설치 후 시작");

  const turboInstalled = describeOnboardingSelection("large-v3-turbo", { "large-v3-turbo": true });
  assert.equal(turboInstalled.confirmLabel, "이 설정으로 시작");

  const cloud = describeOnboardingSelection("gemini", {});
  assert.equal(cloud.statusText, "설치 불필요");
  assert.equal(cloud.showCloudNotice, true);
  assert.equal(cloud.confirmLabel, "클라우드 모드로 시작");
});

test("renderer smoke: low-confidence notice shows range details, more-menu exposes STT+align with API key, and floating preview reverts on close", async () => {
  const playlist = [
    {
      cacheKey: "trk-lowconf",
      path: "C:\\music\\tail_issue.mp3",
      url: "file:///C:/music/tail_issue.mp3",
      title: "Tail Issue",
      artist: "Tester",
      duration: 210,
      metadataLoaded: true
    }
  ];

  const booted = bootRendererApp({
    localStorageSeed: {
      playlist: JSON.stringify(playlist),
      playlist_index: "0"
    },
    settingsOverride: {
      geminiApiKey: "test-api-key",
      floatingOpacity: 0.8,
      floatingBgColor: "#101218",
      floatingFontColor: "#eeeeee",
      floatingAlign: "center",
      floatingFontSize: 20
    },
    cachedByKey: {
      "trk-lowconf": {
        lyrics: [
          { id: "align_001", start: 10, end: 15, text: "Line 1", confidence: 0.9 },
          { id: "align_002", start: 20, end: 25, text: "Line 2", confidence: 0.85 },
          { id: "align_003", start: 30, end: 35, text: "Line 3", confidence: 0.8 },
          { id: "align_004", start: 130, end: 145, text: "Line 4", confidence: 0 },
          { id: "align_005", start: 150, end: 165, text: "Line 5", confidence: 0 }
        ],
        syncOffset: 0,
        embeddedPlainLyrics: ["Line 1", "Line 2", "Line 3", "Line 4", "Line 5"],
        plainLyricsSource: "lrclib_cached",
        metadata: { source: "forced_align" }
      }
    }
  });

  await new Promise((resolve) => setTimeout(resolve, 60));

  const { elementsById, ipcCalls } = booted;

  // 1. Low-confidence banner & badge tooltip include exact line & time range
  assert.equal(elementsById.get("trackStatusBadge").textContent, "싱크 확인 필요 (5줄)");
  assert.match(elementsById.get("alignmentNoticeText").textContent, /4~5번 줄 · 2:10~2:45/);
  assert.match(elementsById.get("trackStatusBadge").title, /4~5번 줄 · 2:10~2:45/);

  // 2. More menu exposes "AI 전사", "AI 가사 보정", and "AI 전사 후 보정" when Gemini API key is configured
  const sttBtn = elementsById.get("menuFallbackSttBtn");
  const mainAlignBtn = elementsById.get("mainAlignButton");
  const sttAlignBtn = elementsById.get("menuFallbackSttAlignBtn");
  assert.equal(sttBtn.style.display, "");
  assert.equal(sttBtn.textContent, "AI 전사");
  assert.equal(elementsById.get("alignButton").style.display, "");
  assert.equal(mainAlignBtn.style.display, "");
  assert.equal(sttAlignBtn.style.display, "");
  assert.equal(sttAlignBtn.textContent, "AI 전사 후 보정");

  sttAlignBtn.click();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(ipcCalls.startTranscription.length, 1);
  assert.equal(ipcCalls.startTranscription[0].options.skipForcedAlign, true);

  // 3. Live floating preview updates immediately and reverts to saved settings on dialog close
  const opacityInput = elementsById.get("settingFloatingOpacity");
  const bgInput = elementsById.get("settingFloatingBgColor");
  const controlsPosSelect = elementsById.get("settingFloatingControlsPosition");
  opacityInput.value = "0.15";
  opacityInput.dispatchEvent({ type: "input" });
  bgInput.value = "#abcdef";
  bgInput.dispatchEvent({ type: "input" });
  controlsPosSelect.value = "top-right";
  controlsPosSelect.dispatchEvent({ type: "change" });

  assert.equal(ipcCalls.previewFloatingVisuals.length >= 3, true);
  const latestPreview = ipcCalls.previewFloatingVisuals[ipcCalls.previewFloatingVisuals.length - 1];
  assert.equal(latestPreview.floatingOpacity, 0.15);
  assert.equal(latestPreview.floatingBgColor, "#abcdef");
  assert.equal(latestPreview.floatingControlsPosition, "top-right");

  elementsById.get("settingsDialog").dispatchEvent({ type: "close" });
  const revertedPreview = ipcCalls.previewFloatingVisuals[ipcCalls.previewFloatingVisuals.length - 1];
  assert.equal(revertedPreview.floatingOpacity, 0.8);
  assert.equal(revertedPreview.floatingBgColor, "#101218");
  assert.equal(revertedPreview.floatingControlsPosition, "bottom-left");
  assert.equal(controlsPosSelect.value, "bottom-left");
  assert.equal(opacityInput.value, 0.8);
});

test("renderer smoke: dev batch forced-align button is hidden in production and visible only with isDevMode", async () => {
  const prodBoot = bootRendererApp({ isDevMode: false });
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(prodBoot.elementsById.get("devBatchAlignBtn").style.display, "none");

  const devBoot = bootRendererApp({ isDevMode: true });
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(devBoot.elementsById.get("devBatchAlignBtn").style.display, "");
});

test("renderer smoke: shortcut capture resolves duplicate conflicts, ignores modifiers, cancels on tab switch, unassigns on Backspace, cancels on Escape, and restores defaults", async () => {
  const { elementsById, docListeners } = bootRendererApp();
  await new Promise((resolve) => setTimeout(resolve, 30));

  const dialog = elementsById.get("settingsDialog");
  dialog.open = true;
  elementsById.get("tabShortcutsBtn").click();

  const dec1Btn = elementsById.get("btnShortcutEditSyncDec1");
  const muteBtn = elementsById.get("btnShortcutToggleMute");
  const syncCurBtn = elementsById.get("btnShortcutEditSyncCurrent");
  const resetBtn = elementsById.get("resetShortcutsBtn");
  const notice = elementsById.get("shortcutConflictNotice");

  const fireKey = (code) => {
    const ev = { code, preventDefault: () => {}, stopPropagation: () => {} };
    for (const fn of docListeners.get("keydown") || []) {
      fn(ev);
    }
  };

  assert.equal(dec1Btn.textContent, "A");
  assert.equal(dec1Btn.title, "A (KeyA)");
  assert.equal(muteBtn.textContent, "M");
  assert.equal(muteBtn.title, "M (KeyM)");
  assert.equal(syncCurBtn.textContent, "R");

  // 1. Modifier-only key is ignored while waiting
  dec1Btn.click();
  assert.equal(dec1Btn.textContent, "키 입력 대기 중...");
  fireKey("ShiftLeft");
  assert.equal(dec1Btn.classList.contains("capturing"), true);

  // 1b. Switching away from Shortcuts tab cancels capture and prevents intercepting keys
  elementsById.get("tabAppBtn").click();
  assert.equal(dec1Btn.classList.contains("capturing"), false);
  assert.equal(dec1Btn.textContent, "A");
  fireKey("KeyK");
  assert.equal(dec1Btn.textContent, "A");
  elementsById.get("tabShortcutsBtn").click();
  dec1Btn.click();

  // 2. Duplicate key (KeyM used by toggleMute) reassigns and unassigns previous action with inline notice
  fireKey("KeyM");
  assert.equal(dec1Btn.textContent, "M");
  assert.equal(dec1Btn.title, "M (KeyM)");
  assert.equal(dec1Btn.classList.contains("capturing"), false);
  assert.equal(muteBtn.textContent, "None");
  assert.equal(muteBtn.classList.contains("is-unassigned"), true);
  assert.equal(notice.style.display, "");
  assert.match(notice.textContent, /M 키는/);
  assert.match(notice.textContent, /음소거 토글/);

  // 3. Backspace unassigns the shortcut
  syncCurBtn.click();
  fireKey("Backspace");
  assert.equal(syncCurBtn.textContent, "None");
  assert.equal(syncCurBtn.classList.contains("is-unassigned"), true);
  assert.match(notice.textContent, /해제/);

  // 4. Escape cancels capture without changing assigned key
  dec1Btn.click();
  fireKey("Escape");
  assert.equal(dec1Btn.textContent, "M");
  assert.equal(dec1Btn.classList.contains("capturing"), false);

  // 4b. Reserved Delete key is rejected with inline notice
  dec1Btn.click();
  fireKey("Delete");
  assert.equal(dec1Btn.textContent, "M");
  assert.equal(dec1Btn.classList.contains("capturing"), false);
  assert.match(notice.textContent, /Delete 키는/);

  // 5. Reset button restores all defaults including WASD+QER
  resetBtn.click();
  assert.equal(dec1Btn.textContent, "A");
  assert.equal(muteBtn.textContent, "M");
  assert.equal(muteBtn.classList.contains("is-unassigned"), false);
  assert.equal(syncCurBtn.textContent, "R");
  assert.equal(elementsById.get("btnShortcutEditPrevLine").textContent, "W");
  assert.equal(elementsById.get("btnShortcutEditNextLine").textContent, "S");
  assert.equal(elementsById.get("btnShortcutEditSyncDec5").textContent, "Q");
  assert.equal(elementsById.get("btnShortcutEditSyncInc5").textContent, "E");
  assert.equal(elementsById.get("btnShortcutEditSyncInc1").textContent, "D");
  assert.match(notice.textContent, /기본값으로 복원/);
});

test("renderer smoke: editing already syncReviewed track keeps Y and deleting all lines deletes cache", async () => {
  const track = {
    cacheKey: "trk-reviewed",
    path: "C:\\music\\reviewed.mp3",
    url: "file:///C:/music/reviewed.mp3",
    title: "Reviewed Song",
    artist: "Tester",
    duration: 180,
    metadataLoaded: true
  };
  const { context, elementsById, ipcCalls } = bootRendererApp({
    localStorageSeed: {
      playlist: JSON.stringify([track]),
      playlist_index: "0"
    },
    cachedByKey: {
      "trk-reviewed": {
        lyrics: [
          { id: "l1", start: 1, end: 3, text: "Line 1", confidence: 0.9 },
          { id: "l2", start: 4, end: 6, text: "Legacy zero", confidence: 0 }
        ],
        syncOffset: 0,
        syncReviewed: true,
        metadata: { source: "forced_align" }
      }
    }
  });
  await new Promise((resolve) => setTimeout(resolve, 60));

  // Re-editing and saving an already reviewed track preserves syncReviewed=true (Y)
  assert.equal(elementsById.get("trackStatusBadge").textContent, "싱크 완료 (2줄)");
  elementsById.get("navEditLyricsBtn").click();
  elementsById.get("saveEditBtn").click();
  await new Promise((resolve) => setTimeout(resolve, 20));

  const lastSave = ipcCalls.saveCachedLyrics.at(-1);
  assert.equal(lastSave?.syncReviewed, true);
  assert.equal(elementsById.get("trackStatusBadge").textContent, "싱크 완료 (2줄)");

  // Deleting all lines in edit mode and saving triggers cache deletion and resets lyrics state
  elementsById.get("navEditLyricsBtn").click();
  vm.runInContext("lyricsViewer.selectAllEditLines(); lyricsViewer.deleteSelectedLines();", context);
  elementsById.get("saveEditBtn").click();
  await new Promise((resolve) => setTimeout(resolve, 30));

  assert.deepEqual(ipcCalls.deleteTrackCache, ["trk-reviewed"]);
  assert.equal(elementsById.get("trackStatusBadge").textContent, "가사 없음");
  assert.match(elementsById.get("trackStatus").textContent, /가사 캐시 삭제됨/);
});

test("renderer smoke: minor (?) forced-align track shows lightweight edit banner, renders status-minor chip, and selects line 1 issue first", async () => {
  const track = {
    cacheKey: "trk-minor",
    path: "C:\\music\\minor.mp3",
    url: "file:///C:/music/minor.mp3",
    title: "Minor Song",
    artist: "Tester",
    duration: 180,
    metadataLoaded: true
  };
  const lyrics = Array.from({ length: 12 }, (_, idx) => ({
    id: `m_${idx + 1}`,
    start: idx * 10 + 1,
    end: idx * 10 + 5,
    text: `Line ${idx + 1}`,
    confidence: idx === 0 || idx === 7 ? 0 : 0.9
  }));
  const { context, elementsById } = bootRendererApp({
    localStorageSeed: {
      playlist: JSON.stringify([track]),
      playlist_index: "0"
    },
    cachedByKey: {
      "trk-minor": {
        lyrics,
        syncOffset: 0,
        syncReviewed: false,
        metadata: { source: "forced_align" }
      }
    }
  });
  await new Promise((resolve) => setTimeout(resolve, 60));

  assert.equal(elementsById.get("trackStatusBadge").textContent, "일부 확인 필요 (2줄)");
  assert.equal(elementsById.get("trackStatusBadge").className, "track-status-badge minor");
  assert.equal(elementsById.get("alignmentNoticeBanner").className, "alignment-notice-banner notice-minor");
  assert.match(elementsById.get("alignmentNoticeText").textContent, /2줄 싱크 확인 필요 \(8번 줄\)/);
  assert.match(elementsById.get("alignmentNoticeText").title, /8번 줄/);
  assert.equal(elementsById.get("noticeVocalRetryBtn").style.display, "none");
  assert.equal(elementsById.get("noticeFallbackSttBtn").style.display, "none");
  assert.equal(elementsById.get("noticeEditPlainBtn").textContent, "오류 줄 편집");
  assert.equal(elementsById.get("mainPrimaryCtaBtn").style.display, "none");

  // Library table must render status-minor class (not downgraded to status-none)
  vm.runInContext("playlist.renderLibraryTable();", context);
  assert.match(elementsById.get("libraryTableBody").innerHTML, /status-chip status-minor/);

  elementsById.get("noticeEditPlainBtn").click();
  assert.equal(vm.runInContext("state.editMode", context), true);
  assert.equal(vm.runInContext("lyricsViewer.selectedEditLineId", context), "m_1");

  elementsById.get("dismissAlignmentNoticeBtn").click();
  assert.equal(elementsById.get("alignmentNoticeText").title, "");
});

test("renderer smoke: unedited save on plain-only track keeps cache and stale delete does not wipe new edits", async () => {
  const plainTrack = {
    cacheKey: "trk-plain-only",
    path: "C:\\music\\plain.mp3",
    url: "file:///C:/music/plain.mp3",
    title: "Plain Only",
    artist: "Tester",
    duration: 180,
    metadataLoaded: true
  };
  const plainBoot = bootRendererApp({
    localStorageSeed: {
      playlist: JSON.stringify([plainTrack]),
      playlist_index: "0"
    },
    cachedByKey: {
      "trk-plain-only": {
        lyrics: [
          { id: "p1", start: 0, end: 0, text: "Plain 1" },
          { id: "p2", start: 0, end: 0, text: "Plain 2" }
        ],
        embeddedPlainLyrics: ["Plain 1", "Plain 2"],
        plainLyricsSource: "user_plain",
        metadata: { source: "user_plain" }
      }
    }
  });
  await new Promise((resolve) => setTimeout(resolve, 60));

  plainBoot.elementsById.get("navEditLyricsBtn").click();
  plainBoot.elementsById.get("saveEditBtn").click();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.deepEqual(plainBoot.ipcCalls.deleteTrackCache, []);

  // Pending delete resolving after a follow-up edit on the same track must not wipe offset/source
  const syncTrack = {
    cacheKey: "trk-race-del",
    path: "C:\\music\\race.mp3",
    url: "file:///C:/music/race.mp3",
    title: "Race Song",
    artist: "Tester",
    duration: 180,
    metadataLoaded: true
  };
  const raceBoot = bootRendererApp({
    localStorageSeed: {
      playlist: JSON.stringify([syncTrack]),
      playlist_index: "0"
    },
    cachedByKey: {
      "trk-race-del": {
        lyrics: [{ id: "r1", start: 1, end: 2, text: "Line 1" }],
        syncOffset: 0,
        metadata: { source: "whisper" }
      }
    }
  });
  await new Promise((resolve) => setTimeout(resolve, 60));

  vm.runInContext(`
    var __resolveDel;
    window.lyricsPlayer.deleteTrackCache = () => new Promise((r) => { __resolveDel = r; });
    lyricsViewer.toggleEditMode(true);
    lyricsViewer.selectAllEditLines();
    lyricsViewer.deleteSelectedLines();
    lyricsViewer.toggleEditMode(false);
    lyricsViewer.toggleEditMode(true);
    lyricsViewer.addEditLine();
    lyricsViewer.setOffset(2);
    state.lyricsSource = "forced_align";
    __resolveDel({ ok: true });
  `, raceBoot.context);
  await new Promise((resolve) => setTimeout(resolve, 30));

  assert.equal(vm.runInContext("state.syncOffset", raceBoot.context), 2);
  assert.equal(vm.runInContext("state.lyricsSource", raceBoot.context), "forced_align");
});
