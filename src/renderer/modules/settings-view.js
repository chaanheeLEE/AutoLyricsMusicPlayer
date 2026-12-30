const SHORTCUT_ACTION_LABELS = Object.freeze({
  togglePlay: "재생 / 일시정지",
  prevTrack: "이전 곡 재생",
  nextTrack: "다음 곡 재생",
  seekBackward: "5초 뒤로 이동",
  seekForward: "5초 앞으로 이동",
  volumeUp: "볼륨 올리기",
  volumeDown: "볼륨 내리기",
  toggleMute: "음소거 토글",
  toggleFloating: "플로팅 가사창 토글",
  editPrevLine: "이전 줄 선택",
  editNextLine: "다음 줄 선택",
  editSyncDec1: "선택 줄 싱크 -0.1초",
  editSyncInc1: "선택 줄 싱크 +0.1초",
  editSyncDec5: "선택 줄 싱크 -0.5초",
  editSyncInc5: "선택 줄 싱크 +0.5초",
  editSyncCurrent: "현재 재생 시점 Sync",
});

const MODIFIER_ONLY_CODES = new Set([
  "ShiftLeft", "ShiftRight",
  "ControlLeft", "ControlRight",
  "AltLeft", "AltRight",
  "MetaLeft", "MetaRight",
]);

const RESERVED_SHORTCUT_CODES = new Set(["Delete"]);

class SettingsView {
  constructor(state, callbacks) {
    this.state = state;
    this.callbacks = callbacks; // { onSave }
    
    this.settingsButton = document.querySelector("#settingsButton");
    this.settingsDialog = document.querySelector("#settingsDialog");
    this.closeSettingsBtn = document.querySelector("#closeSettingsBtn");
    this.saveSettingsButton = document.querySelector("#saveSettingsButton");
    
    this.tabAppBtn = document.querySelector("#tabAppBtn");
    this.tabGeneralBtn = document.querySelector("#tabGeneralBtn");
    this.tabFloatingBtn = document.querySelector("#tabFloatingBtn");
    this.tabShortcutsBtn = document.querySelector("#tabShortcutsBtn");
    this.tabAppContent = document.querySelector("#tabAppContent");
    this.tabGeneralContent = document.querySelector("#tabGeneralContent");
    this.tabFloatingContent = document.querySelector("#tabFloatingContent");
    this.tabShortcutsContent = document.querySelector("#tabShortcutsContent");
    this.whisperSettingsCard = document.querySelector("#whisperSettingsCard");
    
    this.settingTheme = document.querySelector("#settingTheme");
    this.settingLyricsFont = document.querySelector("#settingLyricsFont");
    this.customLyricsFontGroup = document.querySelector("#customLyricsFontGroup");
    this.settingLyricsFontCustom = document.querySelector("#settingLyricsFontCustom");
    this.settingFloatingFont = document.querySelector("#settingFloatingFont");
    this.customFloatingFontGroup = document.querySelector("#customFloatingFontGroup");
    this.settingFloatingFontCustom = document.querySelector("#settingFloatingFontCustom");
    this.settingEngine = document.querySelector("#settingEngine");
    this.settingModel = document.querySelector("#settingModel");
    this.settingWhisperDevice = document.querySelector("#settingWhisperDevice");
    this.settingGeminiModel = document.querySelector("#settingGeminiModel");
    this.settingLanguage = document.querySelector("#settingLanguage");
    this.settingGeminiKey = document.querySelector("#settingGeminiKey");
    this.settingAutoAnalyzeMode = document.querySelector("#settingAutoAnalyzeMode");
    this.settingLrclibPreLookup = document.querySelector("#settingLrclibPreLookup");
    this.autoAnalyzeDesc = document.querySelector("#autoAnalyzeDesc");
    
    this.settingFloatingFontSize = document.querySelector("#settingFloatingFontSize");
    this.settingFloatingOpacity = document.querySelector("#settingFloatingOpacity");
    this.settingFloatingBgColor = document.querySelector("#settingFloatingBgColor");
    this.settingFloatingFontColor = document.querySelector("#settingFloatingFontColor");
    this.settingFloatingAlign = document.querySelector("#settingFloatingAlign");
    this.settingFloatingControlsPosition = document.querySelector("#settingFloatingControlsPosition");
    
    this.valFloatingFontSize = document.querySelector("#valFloatingFontSize");
    this.valFloatingOpacity = document.querySelector("#valFloatingOpacity");
    
    this.clearCacheButton = document.querySelector("#clearCacheButton");
    this.cachePathLabel = document.querySelector("#cachePathLabel");
    this.settingVocalIsolation = document.querySelector("#settingVocalIsolation");

    this.tempShortcuts = {};
    this.capturingAction = null;
    this._isSaving = false;
    this._isClearingCache = false;
    this.shortcutBtns = document.querySelectorAll(".shortcut-capture-btn");
    this.shortcutConflictNotice = document.querySelector("#shortcutConflictNotice");
    this.resetShortcutsBtn = document.querySelector("#resetShortcutsBtn");

    this.modelPanel = new window.ModelSettingsPanel({ state, callbacks });

    this._initEvents();
  }

  _initEvents() {
    this.settingsButton.addEventListener("click", () => this.open());

    if (this.closeSettingsBtn) {
      this.closeSettingsBtn.addEventListener("click", () => this.close());
    }

    if (this.settingsDialog) {
      this.settingsDialog.addEventListener("click", (e) => {
        if (e.target === this.settingsDialog) {
          this.close();
        }
      });
      this.settingsDialog.addEventListener("close", () => {
        this._syncFormFromSettings(this.state.settings || {});
        this._previewFloatingVisuals();
      });
    }

    if (this.tabAppBtn) {
      this.tabAppBtn.addEventListener("click", () => this.switchTab("app"));
    }
    this.tabGeneralBtn.addEventListener("click", () => this.switchTab("general"));
    this.tabFloatingBtn.addEventListener("click", () => this.switchTab("floating"));
    this.tabShortcutsBtn.addEventListener("click", () => this.switchTab("shortcuts"));

    this.settingFloatingFontSize.addEventListener("input", () => {
      this.valFloatingFontSize.textContent = this.settingFloatingFontSize.value;
      this._previewFloatingVisuals();
    });
    
    this.settingFloatingOpacity.addEventListener("input", () => {
      this.valFloatingOpacity.textContent = this.settingFloatingOpacity.value;
      this._previewFloatingVisuals();
    });

    if (this.settingFloatingBgColor) {
      this.settingFloatingBgColor.addEventListener("input", () => this._previewFloatingVisuals());
    }
    if (this.settingFloatingFontColor) {
      this.settingFloatingFontColor.addEventListener("input", () => this._previewFloatingVisuals());
    }
    if (this.settingFloatingAlign) {
      this.settingFloatingAlign.addEventListener("change", () => this._previewFloatingVisuals());
    }
    if (this.settingFloatingControlsPosition) {
      this.settingFloatingControlsPosition.addEventListener("change", () => this._previewFloatingVisuals());
    }

    if (this.settingTheme) {
      this.settingTheme.addEventListener("change", () => {
        document.documentElement.dataset.theme = this.settingTheme.value;
      });
    }

    if (this.settingLyricsFont) {
      this.settingLyricsFont.addEventListener("change", () => {
        this._syncLyricsFontUI(
          this.settingLyricsFont.value,
          this.settingLyricsFontCustom?.value || ""
        );
      });
    }

    if (this.settingLyricsFontCustom) {
      this.settingLyricsFontCustom.addEventListener("input", () => {
        this._syncLyricsFontUI(
          this.settingLyricsFont?.value || "custom",
          this.settingLyricsFontCustom.value
        );
      });
    }

    if (this.settingFloatingFont) {
      this.settingFloatingFont.addEventListener("change", () => {
        this._syncFloatingFontUI(this.settingFloatingFont.value);
        this._previewFloatingVisuals();
      });
    }

    if (this.settingFloatingFontCustom) {
      this.settingFloatingFontCustom.addEventListener("input", () => {
        this._previewFloatingVisuals();
      });
    }

    this.settingGeminiKey.addEventListener("input", () => {
      this.updateAutoAnalyzeDropdownState();
      this.updateSTTEngineUI();
    });
    this.settingEngine.addEventListener("change", () => this.updateSTTEngineUI());
    
    this.saveSettingsButton.addEventListener("click", () => this.save());
    
    this.clearCacheButton.addEventListener("click", () => this.clearCache());

    // 단축키 캡처 버튼 이벤트 바인딩
    this.shortcutBtns.forEach(btn => {
      btn.addEventListener("click", () => {
        if (this.capturingAction) {
          this._renderShortcutButtons();
        }
        const action = btn.dataset.action;
        this.capturingAction = action;
        btn.classList.add("capturing");
        btn.classList.remove("is-unassigned");
        btn.textContent = "키 입력 대기 중...";
      });
    });

    if (this.resetShortcutsBtn) {
      this.resetShortcutsBtn.addEventListener("click", () => {
        this.capturingAction = null;
        this.tempShortcuts = { ...(window.lyricsCore?.DEFAULT_SHORTCUTS || {}) };
        this._renderShortcutButtons();
        this._showShortcutNotice("단축키를 기본값으로 복원했습니다. '설정 저장'을 눌러 적용하세요.");
      });
    }

    // 전역 keydown 감지 (단축키 캡처 시 가로채기)
    document.addEventListener("keydown", (e) => {
      this._handleShortcutCaptureKeyDown(e);
    }, true);
  }

  _showShortcutNotice(message) {
    if (!this.shortcutConflictNotice) return;
    this.shortcutConflictNotice.textContent = message;
    this.shortcutConflictNotice.style.display = "";
  }

  _hideShortcutNotice() {
    if (!this.shortcutConflictNotice) return;
    this.shortcutConflictNotice.textContent = "";
    this.shortcutConflictNotice.style.display = "none";
  }

  _renderShortcutButtons() {
    this.shortcutBtns.forEach((btn) => {
      const action = btn.dataset.action;
      const val = this.tempShortcuts[action] || "";
      const label = val ? window.lyricsCore.formatShortcutLabel(val) : "None";
      btn.textContent = label;
      btn.title = val ? `${label} (${val})` : "할당되지 않음";
      btn.classList.remove("capturing");
      btn.classList.toggle("is-unassigned", !val);
    });
  }

  _handleShortcutCaptureKeyDown(e) {
    if (!this.capturingAction || !this.settingsDialog?.open) return;
    if (this.tabShortcutsContent && !this.tabShortcutsContent.classList.contains("active")) return;

    e.preventDefault();
    e.stopPropagation();

    if (MODIFIER_ONLY_CODES.has(e.code)) {
      return;
    }

    const action = this.capturingAction;
    if (e.code === "Escape") {
      this.capturingAction = null;
      this._renderShortcutButtons();
      return;
    }

    if (RESERVED_SHORTCUT_CODES.has(e.code)) {
      this.capturingAction = null;
      this._renderShortcutButtons();
      this._showShortcutNotice("Delete 키는 가사 편집의 선택 줄 삭제 전용 예약키로 할당할 수 없습니다.");
      return;
    }

    const nextKey = e.code === "Backspace" ? "" : e.code;
    const res = window.lyricsCore.applyShortcutAssignment(this.tempShortcuts, action, nextKey);
    this.tempShortcuts = res.shortcuts;
    this.capturingAction = null;
    this._renderShortcutButtons();

    const targetLabel = SHORTCUT_ACTION_LABELS[action] || action;
    if (nextKey === "") {
      this._showShortcutNotice(`'${targetLabel}' 단축키 할당을 해제했습니다.`);
    } else if (res.clearedAction) {
      const clearedLabel = SHORTCUT_ACTION_LABELS[res.clearedAction] || res.clearedAction;
      const keyLabel = window.lyricsCore.formatShortcutLabel(nextKey);
      this._showShortcutNotice(`${keyLabel} 키는 이미 '${clearedLabel}'에 할당되어 있어 기존 할당을 해제하고 '${targetLabel}'로 교체했습니다.`);
    } else {
      this._hideShortcutNotice();
    }
  }

  switchTab(activeTab) {
    if (this.capturingAction) {
      this.capturingAction = null;
      this._renderShortcutButtons();
    }
    const tabs = [
      { key: "app", btn: this.tabAppBtn, content: this.tabAppContent },
      { key: "general", btn: this.tabGeneralBtn, content: this.tabGeneralContent },
      { key: "floating", btn: this.tabFloatingBtn, content: this.tabFloatingContent },
      { key: "shortcuts", btn: this.tabShortcutsBtn, content: this.tabShortcutsContent },
    ];
    tabs.forEach(({ key, btn, content }) => {
      const isActive = key === activeTab;
      if (btn) {
        btn.classList.toggle("active", isActive);
        btn.setAttribute("aria-selected", String(isActive));
      }
      if (content) {
        content.classList.toggle("active", isActive);
      }
    });
  }

  open() {
    this._syncFormFromSettings(this.state.settings || {});
    this.switchTab("app");
    this.modelPanel.refreshOnOpen();
    this.settingsDialog.showModal();
  }

  close() {
    this.settingsDialog.close();
  }

  _syncLyricsFontUI(preset = "default", customFont = "") {
    this.toggleVisibility(this.customLyricsFontGroup, preset === "custom");
    if (window.lyricsCore?.resolveLyricsFontFamily) {
      const fontFamily = window.lyricsCore.resolveLyricsFontFamily(preset, customFont);
      document.documentElement.style.setProperty("--lyrics-font-family", fontFamily);
    }
  }

  _syncFloatingFontUI(preset = "default") {
    this.toggleVisibility(this.customFloatingFontGroup, preset === "custom");
  }

  _collectFloatingPreviewSettings() {
    return {
      floatingFontSize: Number(this.settingFloatingFontSize?.value) || 18,
      floatingOpacity: this.settingFloatingOpacity?.value !== undefined
        ? Number(this.settingFloatingOpacity.value)
        : 0.85,
      floatingBgColor: this.settingFloatingBgColor?.value || "#0b0d11",
      floatingFontColor: this.settingFloatingFontColor?.value || "#ffffff",
      floatingAlign: this.settingFloatingAlign?.value || "center",
      floatingControlsPosition: this.settingFloatingControlsPosition?.value || "bottom-left",
      floatingFontPreset: this.settingFloatingFont?.value || "default",
      floatingFontCustom: this.settingFloatingFontCustom?.value?.trim() || "",
      lyricsFontPreset: this.settingLyricsFont?.value || this.state.settings?.lyricsFontPreset || "default",
      lyricsFontCustom: this.settingLyricsFontCustom?.value?.trim() || this.state.settings?.lyricsFontCustom || "",
    };
  }

  _previewFloatingVisuals(settingsOverride = null) {
    window.lyricsPlayer?.previewFloatingVisuals?.(settingsOverride || this._collectFloatingPreviewSettings());
  }

  toggleVisibility(element, show) {
    if (element) {
      element.style.display = show ? "" : "none";
    }
  }

  updateSTTEngineUI() {
    const isGemini = this.settingEngine.value === "gemini";

    this.toggleVisibility(this.whisperSettingsCard, !isGemini);
    this.modelPanel.setWhisperSectionsVisible(!isGemini);
    this.updateAutoAnalyzeDropdownState();
  }

  updateAutoAnalyzeDropdownState() {
    const hasApiKey = !!this.settingGeminiKey.value.trim();
    if (this.autoAnalyzeDesc) {
      this.autoAnalyzeDesc.textContent = hasApiKey
        ? "곡 전환 시 보유·공식 가사 텍스트로 로컬 싱크 맞추기를 우선 실행하고, 가사가 없는 곡은 AI 전사(및 선택 시 AI 가사 보정)를 수행합니다."
        : "곡 전환 시 보유·공식 가사 텍스트로 로컬 싱크 맞추기를 자동 실행합니다(API 키 불필요). 보조 AI 가사 보정을 쓰려면 아래에 API 키를 입력하세요.";
    }
  }

  async save() {
    if (this._isSaving) return;
    // STT Engine이 Gemini인데 API Key가 없는 경우 경고 및 가드
    if (this.settingEngine.value === "gemini" && !this.settingGeminiKey.value.trim()) {
      alert("Gemini API Engine을 사용하려면 Gemini API Key를 입력해야 합니다.");
      this.settingGeminiKey.focus();
      return;
    }

    this._isSaving = true;
    if (this.saveSettingsButton) this.saveSettingsButton.disabled = true;
    try {
      const next = {
        theme: this.settingTheme?.value || "lyra",
        lyricsFontPreset: this.settingLyricsFont?.value || "default",
        lyricsFontCustom: this.settingLyricsFontCustom?.value?.trim() || "",
        floatingFontPreset: this.settingFloatingFont?.value || "default",
        floatingFontCustom: this.settingFloatingFontCustom?.value?.trim() || "",
        sttEngine: this.settingEngine.value,
        model: this.settingModel.value,
        whisperDevice: this.settingWhisperDevice.value,
        vocalIsolation: this.settingVocalIsolation ? this.settingVocalIsolation.value === "on" : false,
        geminiModel: this.settingGeminiModel.value,
        language: this.settingLanguage.value || null,
        geminiApiKey: this.settingGeminiKey.value || "",
        autoAnalyzeMode: this.settingAutoAnalyzeMode.value,
        lrclibPreLookup: this.settingLrclibPreLookup ? this.settingLrclibPreLookup.value !== "off" : true,
        floatingFontSize: this.settingFloatingFontSize.value,
        floatingOpacity: this.settingFloatingOpacity.value,
        floatingBgColor: this.settingFloatingBgColor.value,
        floatingFontColor: this.settingFloatingFontColor.value,
        floatingAlign: this.settingFloatingAlign.value,
        floatingControlsPosition: this.settingFloatingControlsPosition?.value || "bottom-left",
        shortcuts: this.tempShortcuts,
      };
      const saved = await window.lyricsPlayer.saveSettings(next);
      this.state.settings = saved;
      if (saved.theme) {
        document.documentElement.dataset.theme = saved.theme;
        localStorage.setItem("theme", saved.theme);
      }
      this.close();
      this.callbacks.onSave(saved);
    } finally {
      this._isSaving = false;
      if (this.saveSettingsButton) this.saveSettingsButton.disabled = false;
    }
  }

  async clearCache() {
    if (this._isClearingCache) return;
    this._isClearingCache = true;
    if (this.clearCacheButton) this.clearCacheButton.disabled = true;
    try {
      const result = await window.lyricsPlayer.clearCache();
      if (result?.ok) {
        this.clearCacheButton.textContent = `정리 완료 (${result.cleared}개)`;
        setTimeout(() => { this.clearCacheButton.textContent = "캐시 비우기"; }, 2500);
      }
    } finally {
      this._isClearingCache = false;
      if (this.clearCacheButton) this.clearCacheButton.disabled = false;
    }
  }

  syncFromState() {
    this._syncFormFromSettings(this.state.settings || {});
  }

  _syncFormFromSettings(settings = {}) {
    this.capturingAction = null;

    const theme = settings.theme || "lyra";
    if (this.settingTheme) {
      this.settingTheme.value = theme;
    }
    document.documentElement.dataset.theme = theme;

    const lyricsFontPreset = settings.lyricsFontPreset || "default";
    const lyricsFontCustom = settings.lyricsFontCustom || "";
    if (this.settingLyricsFont) {
      this.settingLyricsFont.value = lyricsFontPreset;
    }
    if (this.settingLyricsFontCustom) {
      this.settingLyricsFontCustom.value = lyricsFontCustom;
    }
    this._syncLyricsFontUI(lyricsFontPreset, lyricsFontCustom);

    const floatingFontPreset = settings.floatingFontPreset || "default";
    const floatingFontCustom = settings.floatingFontCustom || "";
    if (this.settingFloatingFont) {
      this.settingFloatingFont.value = floatingFontPreset;
    }
    if (this.settingFloatingFontCustom) {
      this.settingFloatingFontCustom.value = floatingFontCustom;
    }
    this._syncFloatingFontUI(floatingFontPreset);

    if (this.settingEngine) this.settingEngine.value = settings.sttEngine || "whisper";
    if (this.settingModel && settings.model) this.settingModel.value = settings.model;
    if (this.settingWhisperDevice) this.settingWhisperDevice.value = settings.whisperDevice || "auto";
    if (this.settingVocalIsolation) {
      this.settingVocalIsolation.value = settings.vocalIsolation ? "on" : "off";
    }
    if (this.settingGeminiModel) this.settingGeminiModel.value = settings.geminiModel || "gemini-3.5-flash-lite";
    if (this.settingLanguage) this.settingLanguage.value = settings.language || "";
    if (this.settingGeminiKey) this.settingGeminiKey.value = settings.geminiApiKey || "";
    if (this.settingAutoAnalyzeMode) this.settingAutoAnalyzeMode.value = settings.autoAnalyzeMode || "off";
    if (this.settingLrclibPreLookup) {
      this.settingLrclibPreLookup.value = settings.lrclibPreLookup !== false ? "on" : "off";
    }
    this.updateSTTEngineUI();

    const savedFloatingFontSize = settings.floatingFontSize ?? 18;
    if (this.settingFloatingFontSize) this.settingFloatingFontSize.value = savedFloatingFontSize;
    if (this.valFloatingFontSize) this.valFloatingFontSize.textContent = savedFloatingFontSize;

    const savedFloatingOpacity = settings.floatingOpacity !== undefined ? settings.floatingOpacity : 0.85;
    if (this.settingFloatingOpacity) this.settingFloatingOpacity.value = savedFloatingOpacity;
    if (this.valFloatingOpacity) this.valFloatingOpacity.textContent = savedFloatingOpacity;

    if (this.settingFloatingBgColor) this.settingFloatingBgColor.value = settings.floatingBgColor || "#0b0d11";
    if (this.settingFloatingFontColor) this.settingFloatingFontColor.value = settings.floatingFontColor || "#ffffff";
    if (this.settingFloatingAlign) this.settingFloatingAlign.value = settings.floatingAlign || "center";
    if (this.settingFloatingControlsPosition) {
      this.settingFloatingControlsPosition.value = settings.floatingControlsPosition || "bottom-left";
    }

    // 단축키 UI 값 맵핑 및 캡처 대기 상태 초기화
    this.tempShortcuts = {
      ...(window.lyricsCore?.DEFAULT_SHORTCUTS || {}),
      ...(settings.shortcuts && typeof settings.shortcuts === "object" ? settings.shortcuts : {})
    };
    this._hideShortcutNotice();
    this._renderShortcutButtons();
  }

  bindConfigValues(settings, dataPath) {
    this._syncFormFromSettings(settings || {});
    const theme = settings?.theme || "lyra";
    localStorage.setItem("theme", theme);
    if (this.cachePathLabel) this.cachePathLabel.textContent = dataPath;

    // 모델 목록 및 CUDA / 보컬 분리 모델 상태 비동기 갱신
    this.modelPanel.refreshAll();
  }
}

window.SettingsView = SettingsView;
