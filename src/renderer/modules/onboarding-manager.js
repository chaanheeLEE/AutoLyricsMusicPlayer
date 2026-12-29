/**
 * OnboardingManager
 * 첫 실행 시 기본 가사 생성 엔진 선택 및 설치 온보딩 플로우를 관리합니다.
 */
const ONBOARDING_MODEL_PRESETS = Object.freeze({
  small: {
    id: "small",
    title: "Whisper Small",
    badge: "권장",
    badgeClass: "badge-recommend",
    desc: "대부분의 PC에 가장 알맞은 기본 모델입니다. (가사 싱크 맞추기 · AI 전사 지원)",
    size: "약 480 MB",
    isCloud: false
  },
  base: {
    id: "base",
    title: "Whisper Base",
    badge: "경량",
    badgeClass: "badge-default",
    desc: "저장 공간이 적거나 저사양 PC에서 가볍게 시작할 때 적합합니다.",
    size: "약 145 MB",
    isCloud: false
  },
  "large-v3-turbo": {
    id: "large-v3-turbo",
    title: "Whisper Large-v3 Turbo",
    badge: "고정밀",
    badgeClass: "badge-default",
    desc: "가사가 없는 곡의 AI 전사 정확도를 높이고 싶을 때 선택하는 대용량 모델입니다.",
    size: "약 1.6 GB",
    isCloud: false
  },
  gemini: {
    id: "gemini",
    title: "클라우드 AI 직접 연결",
    badge: "무설치",
    badgeClass: "badge-cloud",
    desc: "로컬 모델 다운로드 없이 클라우드 AI로 오디오를 처리합니다.",
    size: "없음 (0 MB)",
    isCloud: true
  }
});

function describeOnboardingSelection(modelId, installedMap = {}) {
  const preset = ONBOARDING_MODEL_PRESETS[modelId] || ONBOARDING_MODEL_PRESETS.small;
  if (preset.isCloud) {
    return {
      ...preset,
      statusText: "설치 불필요",
      isInstalled: true,
      showCloudNotice: true,
      confirmLabel: "클라우드 모드로 시작"
    };
  }

  const known = Object.prototype.hasOwnProperty.call(installedMap || {}, preset.id)
    ? installedMap[preset.id]
    : undefined;
  const isInstalled = known === true;
  let statusText = "상태 확인 중…";
  if (known === true) statusText = "설치됨";
  else if (known === false) statusText = "미설치";

  let confirmLabel = preset.id === "small" ? "추천 모델 설치 후 시작" : "선택한 모델 설치 후 시작";
  if (isInstalled) {
    confirmLabel = "이 설정으로 시작";
  }

  return {
    ...preset,
    statusText,
    isInstalled,
    showCloudNotice: false,
    confirmLabel
  };
}

class OnboardingManager {
  constructor(state, callbacks = {}) {
    this.state = state;
    this.callbacks = callbacks;
    this.installedMap = {};
    this._confirmBusy = false;
    this.dialog = document.querySelector("#onboardingDialog");
    this.confirmBtn = document.querySelector("#onboardingConfirmBtn");
    this.skipBtn = document.querySelector("#onboardingSkipBtn");
    this.progressBox = document.querySelector("#onboardingProgressBox");
    this.progressMsg = document.querySelector("#onboardingProgressMsg");
    this.progressPct = document.querySelector("#onboardingProgressPct");
    this.progressBar = document.querySelector("#onboardingProgressBar");

    this.modelSelect = document.querySelector("#onboardingModelSelect");
    this.selectedTitle = document.querySelector("#onboardingSelectedTitle");
    this.selectedBadge = document.querySelector("#onboardingSelectedBadge");
    this.selectedDesc = document.querySelector("#onboardingSelectedDesc");
    this.selectedSize = document.querySelector("#onboardingSelectedSize");
    this.statusTag = document.querySelector("#onboardingStatusTag");
    this.cloudNotice = document.querySelector("#onboardingCloudNotice");

    this._initSelection();
    this._initButtons();
    this._syncSelectionUI();

    if (typeof window !== "undefined" && window.lyricsPlayer?.onModelDownloadProgress) {
      window.lyricsPlayer.onModelDownloadProgress((msg) => {
        this._handleProgress(msg);
      });
    }
  }

  _initSelection() {
    this.modelSelect?.addEventListener("change", () => {
      this._syncSelectionUI();
    });
  }

  _initButtons() {
    this.confirmBtn?.addEventListener("click", () => this._onConfirm());
    this.skipBtn?.addEventListener("click", () => this._onSkip());
    this.dialog?.addEventListener("cancel", (e) => {
      if (this._confirmBusy || this.confirmBtn?.disabled) {
        e.preventDefault();
      }
    });
  }

  async show() {
    if (!this.dialog) return;
    await this._refreshInstalledModels();
    this.dialog.showModal();
  }

  async _refreshInstalledModels() {
    try {
      const result = await window.lyricsPlayer.listModels();
      if (!Array.isArray(result?.models)) return;
      const nextMap = {};
      for (const m of result.models) {
        if (m?.id) {
          nextMap[m.id] = Boolean(m.downloaded);
        }
      }
      this.installedMap = nextMap;
    } catch (e) {
      console.warn("[Onboarding] Failed to check model status:", e);
    }
    this._syncSelectionUI();
  }

  _getSelectedModelId() {
    const val = this.modelSelect?.value;
    return ONBOARDING_MODEL_PRESETS[val] ? val : "small";
  }

  _syncSelectionUI() {
    const info = describeOnboardingSelection(this._getSelectedModelId(), this.installedMap);
    if (this.selectedTitle) this.selectedTitle.textContent = info.title;
    if (this.selectedBadge) {
      this.selectedBadge.textContent = info.badge;
      this.selectedBadge.className = `model-badge ${info.badgeClass}`;
    }
    if (this.selectedDesc) this.selectedDesc.textContent = info.desc;
    if (this.selectedSize) this.selectedSize.textContent = info.size;
    if (this.statusTag) {
      this.statusTag.textContent = info.statusText;
      this.statusTag.style.color = info.isInstalled ? "var(--accent)" : "var(--text-secondary)";
    }
    if (this.cloudNotice) {
      this.cloudNotice.style.display = info.showCloudNotice ? "" : "none";
    }
    if (this.confirmBtn && !this.confirmBtn.disabled) {
      this.confirmBtn.textContent = info.confirmLabel;
    }
  }

  async _onConfirm() {
    if (this._confirmBusy) return;
    this._confirmBusy = true;
    this._setConfirmBusy(true);

    const modelId = this._getSelectedModelId();

    try {
      if (modelId === "gemini") {
        await this._applyAndFinish("gemini", null);
        return;
      }

      let alreadyInstalled = false;
      try {
        const result = await window.lyricsPlayer.listModels();
        const found = result?.models?.find((m) => m.id === modelId);
        alreadyInstalled = found?.downloaded === true;
      } catch { /* ignore */ }

      if (alreadyInstalled) {
        await this._applyAndFinish("whisper", modelId);
        return;
      }

      if (this.progressBox) this.progressBox.style.display = "";

      await window.lyricsPlayer.downloadModel(modelId);
      await this._applyAndFinish("whisper", modelId);
    } catch (err) {
      console.error("[Onboarding] Download failed:", err);
      if (this.progressBox) this.progressBox.style.display = "none";
      alert(`모델 다운로드에 실패했습니다: ${err.message || err}`);
    } finally {
      this._confirmBusy = false;
      this._setConfirmBusy(false);
    }
  }

  async _applyAndFinish(engine, modelId) {
    try {
      const current = await window.lyricsPlayer.loadSettings();
      const next = {
        ...current,
        firstRunCompleted: true,
        sttEngine: engine,
      };
      if (modelId) next.model = modelId;
      const saved = await window.lyricsPlayer.saveSettings(next);
      this.state.settings = saved;
      this.callbacks?.onFinish?.(saved);
    } catch (e) {
      console.warn("[Onboarding] Failed to save settings:", e);
    }
    this._close();
  }

  async _onSkip() {
    try {
      const current = await window.lyricsPlayer.loadSettings();
      const next = { ...current, firstRunCompleted: true };
      const saved = await window.lyricsPlayer.saveSettings(next);
      this.state.settings = saved;
    } catch { /* ignore */ }
    this._close();
  }

  _handleProgress(msg) {
    if (!this.progressBox || this.progressBox.style.display === "none") return;

    const pct = msg.percent != null ? Math.round(msg.percent * 100) : null;
    if (this.progressMsg) {
      this.progressMsg.textContent = msg.message || `${msg.modelId} 다운로드 중…`;
    }
    if (this.progressBar && pct != null) {
      this.progressBar.style.width = `${pct}%`;
    }
    if (this.progressPct) {
      this.progressPct.textContent = pct != null ? `${pct}%` : "…";
    }
  }

  _setConfirmBusy(busy) {
    if (this.confirmBtn) {
      this.confirmBtn.disabled = busy;
      if (busy) {
        this.confirmBtn.textContent = "다운로드 중…";
      } else {
        this._syncSelectionUI();
      }
    }
    if (this.skipBtn) this.skipBtn.disabled = busy;
    if (this.modelSelect) this.modelSelect.disabled = busy;
  }

  _close() {
    if (this.dialog) this.dialog.close();
  }
}

if (typeof window !== "undefined") {
  window.OnboardingManager = OnboardingManager;
}
if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    OnboardingManager,
    ONBOARDING_MODEL_PRESETS,
    describeOnboardingSelection
  };
}
