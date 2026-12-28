const ICON_PLAY = `<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5.5v13l11-6.5-11-6.5z"/></svg>`;
const ICON_PAUSE = `<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 5h4v14H6V5zm8 0h4v14h-4V5z"/></svg>`;
const ICON_VOLUME_ON = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`;
const ICON_VOLUME_MUTE = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`;
const ICON_REPEAT_ALL = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>`;
const ICON_REPEAT_ONE = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/><path d="M11 10h1v4"/></svg>`;

const VOLUME_STORAGE_KEY = "player_volume";
const DEFAULT_VOLUME = 0.85;

function clampVolume(value, fallback = DEFAULT_VOLUME) {
  if (value === null || value === undefined || value === "") {
    return fallback;
  }
  const num = Number(value);
  if (!Number.isFinite(num)) {
    return fallback;
  }
  return Math.min(1, Math.max(0, num));
}

class PlayerController {
  constructor(state, callbacks, runtime = {}) {
    this.state = state;
    this.callbacks = callbacks || {}; // { onTimeUpdate, onStateChange, onEnded, onPrev, onNext }
    const doc = runtime.doc || (typeof document !== "undefined" ? document : null);
    this.storage = runtime.storage || (typeof localStorage !== "undefined" ? localStorage : null);
    this.audio = doc?.querySelector?.("#audio") || null;
    this.playButton = doc?.querySelector?.("#playButton") || null;
    this.prevButton = doc?.querySelector?.("#prevButton") || null;
    this.nextButton = doc?.querySelector?.("#nextButton") || null;
    this.seekBar = doc?.querySelector?.("#seekBar") || null;
    this.volumeBar = doc?.querySelector?.("#volumeBar") || null;
    this.volumeIcon = doc?.querySelector?.("#volumeIcon") || null;
    this.currentTimeLabel = doc?.querySelector?.("#currentTime") || null;
    this.durationLabel = doc?.querySelector?.("#duration") || null;
    this.shuffleButton = doc?.querySelector?.("#shuffleButton") || null;
    this.repeatButton = doc?.querySelector?.("#repeatButton") || null;

    this._initEvents();
  }

  _initEvents() {
    this.playButton.addEventListener("click", () => this.togglePlay());
    this.prevButton.addEventListener("click", () => this.prev());
    this.nextButton.addEventListener("click", () => this.next());
    this.shuffleButton.addEventListener("click", () => this.toggleShuffle());
    if (this.repeatButton) {
      this.repeatButton.addEventListener("click", () => this.toggleRepeat());
    }

    this.volumeBar.addEventListener("input", () => {
      this._applyVolume(Number(this.volumeBar.value), { persist: true });
    });

    this.seekBar.addEventListener("input", () => {
      if (Number.isFinite(this.audio.duration)) {
        this.audio.currentTime = (Number(this.seekBar.value) / 1000) * this.audio.duration;
      }
      this.updateSeekFill();
    });

    this.audio.addEventListener("loadedmetadata", () => {
      this.durationLabel.textContent = window.lyricsCore.formatClock(this.audio.duration);
      this.seekBar.value = "0";
      this.updateSeekFill();
      this.updatePlaybackPosition();
    });

    this.audio.addEventListener("play", () => {
      this.playButton.innerHTML = ICON_PAUSE;
      this.callbacks.onStateChange("Playing");
      if ("mediaSession" in navigator) {
        navigator.mediaSession.playbackState = "playing";
      }
      this.updatePlaybackPosition();
    });

    this.audio.addEventListener("pause", () => {
      this.playButton.innerHTML = ICON_PLAY;
      this.callbacks.onStateChange("Paused");
      if ("mediaSession" in navigator) {
        navigator.mediaSession.playbackState = "paused";
      }
      this.updatePlaybackPosition();
    });

    this.audio.addEventListener("seeking", () => {
      this.updatePlaybackPosition();
    });

    this.audio.addEventListener("timeupdate", () => {
      this.currentTimeLabel.textContent = window.lyricsCore.formatClock(this.audio.currentTime);
      if (Number.isFinite(this.audio.duration) && this.audio.duration > 0) {
        this.seekBar.value = String(Math.round((this.audio.currentTime / this.audio.duration) * 1000));
      }
      this.updateSeekFill();
      this.callbacks.onTimeUpdate(this.audio.currentTime);
    });

    this.audio.addEventListener("ended", () => {
      this.playButton.innerHTML = ICON_PLAY;
      if (this.state.repeatMode === "one") {
        this.audio.currentTime = 0;
        this.play();
        return;
      }
      this.callbacks.onStateChange("Ended");
      if ("mediaSession" in navigator) {
        navigator.mediaSession.playbackState = "none";
      }
      this.callbacks.onEnded();
    });

    this.audio.addEventListener("error", () => {
      if (this.state.track?.path && typeof this.callbacks.onAudioError === "function") {
        this.callbacks.onAudioError(this.state.track);
      }
    });

    const initialVol = this._readSavedVolume(clampVolume(this.volumeBar?.value, DEFAULT_VOLUME));
    this._applyVolume(initialVol, { persist: false });
    this.updateSeekFill();
    this.updateRepeatUI();
  }

  _readSavedVolume(fallback = DEFAULT_VOLUME) {
    try {
      const raw = this.storage?.getItem?.(VOLUME_STORAGE_KEY);
      if (raw === null || raw === undefined || raw === "") {
        return clampVolume(fallback, DEFAULT_VOLUME);
      }
      return clampVolume(raw, clampVolume(fallback, DEFAULT_VOLUME));
    } catch {
      return clampVolume(fallback, DEFAULT_VOLUME);
    }
  }

  _persistVolume(vol) {
    try {
      this.storage?.setItem?.(VOLUME_STORAGE_KEY, String(vol));
    } catch {
      // 스토리지 접근 불가 환경에서는 무시
    }
  }

  _applyVolume(vol, { persist = true } = {}) {
    const clamped = clampVolume(vol, DEFAULT_VOLUME);
    if (this.audio) {
      this.audio.volume = clamped;
    }
    if (this.volumeBar) {
      this.volumeBar.value = String(clamped);
    }
    if (clamped > 0) {
      this.state.savedVolume = clamped;
    } else if (!(Number.isFinite(this.state.savedVolume) && this.state.savedVolume > 0)) {
      this.state.savedVolume = DEFAULT_VOLUME;
    }
    this.updateVolumeFill();
    this.updateVolumeIcon();
    if (persist) {
      this._persistVolume(clamped);
    }
  }

  updateSeekFill() {
    if (!this.seekBar) return;
    const max = Number(this.seekBar.max) || 1000;
    const pct = Math.min(100, Math.max(0, (Number(this.seekBar.value) / max) * 100));
    this.seekBar.style.setProperty("--seek-pct", `${pct}%`);
  }

  updateVolumeFill() {
    if (!this.volumeBar) return;
    const pct = Math.min(100, Math.max(0, Number(this.volumeBar.value) * 100));
    this.volumeBar.style.setProperty("--vol-pct", `${pct}%`);
  }

  updateVolumeIcon() {
    if (!this.volumeIcon) return;
    const isMuted = this.audio.volume <= 0;
    this.volumeIcon.innerHTML = isMuted ? ICON_VOLUME_MUTE : ICON_VOLUME_ON;
    this.volumeIcon.title = isMuted ? "음소거 해제" : "음소거";
  }

  toggleRepeat() {
    const order = ["all", "one", "off"];
    const idx = order.indexOf(this.state.repeatMode || "all");
    this.state.repeatMode = order[(idx + 1) % order.length];
    this.updateRepeatUI();
    try {
      this.storage?.setItem?.("repeat_mode", this.state.repeatMode);
    } catch { /* ignore */ }
  }

  updateRepeatUI() {
    if (!this.repeatButton) return;
    const mode = this.state.repeatMode || "all";
    this.repeatButton.classList.toggle("active", mode !== "off");
    this.repeatButton.innerHTML = mode === "one" ? ICON_REPEAT_ONE : ICON_REPEAT_ALL;
    const labels = {
      all: "반복: 전체 반복",
      one: "반복: 한 곡 반복",
      off: "반복: 끄기"
    };
    this.repeatButton.title = labels[mode] || labels.all;
  }

  loadTrack(track, autoPlay = true) {
    this.audio.src = track.url;
    this.seekBar.value = "0";
    this.updateSeekFill();
    if (autoPlay) {
      this.audio.play().catch(() => {});
    }
  }

  play() {
    this.audio.play().catch(() => {});
  }

  pause() {
    this.audio.pause();
  }

  togglePlay() {
    if (this.state.playlist.length === 0) return;
    if (this.audio.paused) {
      this.play();
    } else {
      this.pause();
    }
  }

  toggleShuffle() {
    this.state.shuffle = !this.state.shuffle;
    this.shuffleButton.title = `셔플: ${this.state.shuffle ? "ON" : "OFF"}`;
    this.shuffleButton.classList.toggle("active", this.state.shuffle);
    try {
      this.storage?.setItem?.("shuffle", String(this.state.shuffle));
    } catch { /* ignore */ }
    if (typeof this.callbacks.onShuffleChange === "function") {
      this.callbacks.onShuffleChange(this.state.shuffle);
    }
  }

  prev() {
    this.callbacks.onPrev();
  }

  next() {
    this.callbacks.onNext();
  }

  getCurrentTime() {
    return this.audio.currentTime;
  }

  setCurrentTime(time) {
    this.audio.currentTime = time;
  }

  getDuration() {
    return this.audio.duration;
  }

  isPlaying() {
    return !this.audio.paused;
  }

  updatePlaybackPosition() {
    if (!("mediaSession" in navigator)) return;
    if (Number.isFinite(this.audio.duration) && this.audio.duration > 0) {
      navigator.mediaSession.setPositionState({
        duration: this.audio.duration,
        playbackRate: this.audio.playbackRate || 1.0,
        position: this.audio.currentTime
      });
    }
  }

  setVolume(vol) {
    this._applyVolume(vol, { persist: true });
  }

  setEnabled(enabled) {
    this.playButton.disabled = !enabled;
    this.prevButton.disabled = !enabled;
    this.nextButton.disabled = !enabled;
    this.seekBar.disabled = !enabled;
    this.shuffleButton.disabled = !enabled;
    if (this.repeatButton) {
      this.repeatButton.disabled = !enabled;
    }
  }
}

if (typeof window !== "undefined") {
  window.PlayerController = PlayerController;
}
if (typeof module !== "undefined" && module.exports) {
  module.exports = { PlayerController, VOLUME_STORAGE_KEY, DEFAULT_VOLUME, clampVolume };
}
