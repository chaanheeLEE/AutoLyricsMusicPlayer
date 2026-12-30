const { app } = require("electron");
const fs = require("node:fs/promises");
const path = require("node:path");
const { DEFAULT_SHORTCUTS } = require("../../shared/lyrics-core");

const DEFAULT_SETTINGS = {
  theme: "lyra",
  sttEngine: "whisper",
  model: "base",
  whisperDevice: "auto",
  vocalIsolation: false,
  language: null,
  geminiApiKey: "",
  geminiModel: "gemini-3.5-flash-lite",
  autoAnalyzeMode: "off",
  lrclibPreLookup: true,
  firstRunCompleted: false,
  lyricsFontPreset: "default",
  lyricsFontCustom: "",
  floatingFontPreset: "default",
  floatingFontCustom: "",
  floatingFontSize: 18,
  floatingOpacity: 0.85,
  floatingBgColor: "#0b0d11",
  floatingFontColor: "#ffffff",
  floatingAlign: "center",
  floatingControlsPosition: "bottom-left",
  shortcuts: { ...DEFAULT_SHORTCUTS },
};

function getFloatingBoundsPath() {
  return path.join(app.getPath("userData"), "floating-bounds.json");
}

async function loadFloatingBounds() {
  try {
    const raw = await fs.readFile(getFloatingBoundsPath(), "utf8");
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function saveFloatingBounds(bounds) {
  await fs.writeFile(getFloatingBoundsPath(), JSON.stringify(bounds), "utf8");
}

function getSettingsPath() {
  return path.join(app.getPath("userData"), "settings.json");
}

function mergeShortcutsWithDefaults(savedShortcuts) {
  const saved = savedShortcuts && typeof savedShortcuts === "object" ? savedShortcuts : {};
  const merged = {};
  const usedCodes = new Set();

  for (const [action, rawCode] of Object.entries(saved)) {
    const code = typeof rawCode === "string" ? rawCode.trim() : "";
    merged[action] = code;
    if (code) {
      usedCodes.add(code);
    }
  }

  for (const [action, defaultCode] of Object.entries(DEFAULT_SETTINGS.shortcuts)) {
    if (Object.prototype.hasOwnProperty.call(saved, action)) {
      continue;
    }
    if (defaultCode && usedCodes.has(defaultCode)) {
      merged[action] = "";
    } else {
      merged[action] = defaultCode;
      if (defaultCode) {
        usedCodes.add(defaultCode);
      }
    }
  }

  return merged;
}

async function loadSettings() {
  try {
    const raw = await fs.readFile(getSettingsPath(), "utf8");
    const parsed = JSON.parse(raw);
    
    // 하위 호환성 유지: 기존 boolean autoAnalyze를 autoAnalyzeMode로 승격 컨버팅
    if (parsed.autoAnalyzeMode === undefined && parsed.autoAnalyze !== undefined) {
      parsed.autoAnalyzeMode = parsed.autoAnalyze ? "analyze" : "off";
    }

    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      shortcuts: mergeShortcutsWithDefaults(parsed?.shortcuts)
    };
  } catch {
    return { ...DEFAULT_SETTINGS, shortcuts: { ...DEFAULT_SETTINGS.shortcuts } };
  }
}

function normalizeFontPreset(value) {
  return ["default", "serif", "rounded", "mono", "custom"].includes(value)
    ? value
    : DEFAULT_SETTINGS.lyricsFontPreset;
}

function normalizeCustomFont(value) {
  return typeof value === "string" ? value.trim().slice(0, 120) : "";
}

const FLOATING_CONTROLS_POSITIONS = new Set([
  "bottom-left",
  "bottom-center",
  "bottom-right",
  "top-left",
  "top-center",
  "top-right",
]);

function normalizeFloatingControlsPosition(value) {
  return FLOATING_CONTROLS_POSITIONS.has(value)
    ? value
    : DEFAULT_SETTINGS.floatingControlsPosition;
}

async function saveSettings(settings) {
  const src = settings && typeof settings === "object" ? settings : {};
  const fontSizeRaw = Number(src.floatingFontSize);
  const opacityRaw = Number(src.floatingOpacity);
  const sttEngine = ["whisper", "gemini"].includes(src.sttEngine)
    ? src.sttEngine
    : DEFAULT_SETTINGS.sttEngine;
  const whisperDevice = ["auto", "cuda", "cpu"].includes(src.whisperDevice)
    ? src.whisperDevice
    : DEFAULT_SETTINGS.whisperDevice;

  const safe = {
    theme: src.theme === "emerald" ? "emerald" : "lyra",
    sttEngine,
    model: typeof src.model === "string" && src.model.trim() ? src.model.trim() : DEFAULT_SETTINGS.model,
    whisperDevice,
    vocalIsolation: src.vocalIsolation !== undefined ? Boolean(src.vocalIsolation) : DEFAULT_SETTINGS.vocalIsolation,
    language: typeof src.language === "string" && src.language.trim() ? src.language.trim() : null,
    geminiApiKey: typeof src.geminiApiKey === "string" ? src.geminiApiKey : "",
    geminiModel: typeof src.geminiModel === "string" && src.geminiModel.trim() ? src.geminiModel.trim() : DEFAULT_SETTINGS.geminiModel,
    autoAnalyzeMode: typeof src.autoAnalyzeMode === "string" && src.autoAnalyzeMode.trim() ? src.autoAnalyzeMode.trim() : "off",
    lrclibPreLookup: src.lrclibPreLookup !== undefined ? Boolean(src.lrclibPreLookup) : DEFAULT_SETTINGS.lrclibPreLookup,
    firstRunCompleted: src.firstRunCompleted !== undefined ? Boolean(src.firstRunCompleted) : DEFAULT_SETTINGS.firstRunCompleted,
    lyricsFontPreset: normalizeFontPreset(src.lyricsFontPreset),
    lyricsFontCustom: normalizeCustomFont(src.lyricsFontCustom),
    floatingFontPreset: normalizeFontPreset(src.floatingFontPreset),
    floatingFontCustom: normalizeCustomFont(src.floatingFontCustom),
    floatingFontSize: Number.isFinite(fontSizeRaw) ? Math.min(48, Math.max(10, fontSizeRaw)) : DEFAULT_SETTINGS.floatingFontSize,
    floatingOpacity: Number.isFinite(opacityRaw) ? Math.min(1, Math.max(0, opacityRaw)) : DEFAULT_SETTINGS.floatingOpacity,
    floatingBgColor: typeof src.floatingBgColor === "string" && src.floatingBgColor.trim() ? src.floatingBgColor.trim() : DEFAULT_SETTINGS.floatingBgColor,
    floatingFontColor: typeof src.floatingFontColor === "string" && src.floatingFontColor.trim() ? src.floatingFontColor.trim() : DEFAULT_SETTINGS.floatingFontColor,
    floatingAlign: ["left", "center", "right"].includes(src.floatingAlign) ? src.floatingAlign : DEFAULT_SETTINGS.floatingAlign,
    floatingControlsPosition: normalizeFloatingControlsPosition(src.floatingControlsPosition),
    shortcuts: mergeShortcutsWithDefaults(src.shortcuts),
  };
  await fs.writeFile(getSettingsPath(), JSON.stringify(safe, null, 2), "utf8");
  return safe;
}

module.exports = {
  DEFAULT_SETTINGS,
  mergeShortcutsWithDefaults,
  loadFloatingBounds,
  saveFloatingBounds,
  loadSettings,
  saveSettings
};
