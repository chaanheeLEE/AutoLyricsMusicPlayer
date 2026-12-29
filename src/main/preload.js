const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("lyricsPlayer", {
  isDevMode: process.argv.includes("--alp-dev"),
  openTrack: () => ipcRenderer.invoke("track:open"),
  getTrackAlbumArt: (payload) => ipcRenderer.invoke("track:get-album-art", payload),
  getTrackMetadata: (payload) => ipcRenderer.invoke("track:get-metadata", payload),
  prefetchTrack: (track) => ipcRenderer.invoke("track:prefetch", track),
  checkTrackExists: (filePath) => ipcRenderer.invoke("track:check-exists", filePath),
  relocateTrack: (track) => ipcRenderer.invoke("track:relocate", track),
  loadCachedLyrics: (track) => ipcRenderer.invoke("lyrics-cache:load", track),
  saveCachedLyrics: (payload) => ipcRenderer.invoke("lyrics-cache:save", payload),
  getLyricsCacheStatuses: (cacheKeys) => ipcRenderer.invoke("lyrics-cache:status-batch", cacheKeys),
  deleteTrackCache: (track) => ipcRenderer.invoke("lyrics-cache:delete-track", track),
  exportLyrics: (payload) => ipcRenderer.invoke("lyrics:export", payload),
  embedLyricsToFile: (payload) => ipcRenderer.invoke("lyrics:embed-to-file", payload),
  toggleFloating: (shouldShow) => ipcRenderer.invoke("floating:toggle", shouldShow),
  updateFloatingLine: (payload) => ipcRenderer.send("floating:update-line", payload),
  setFloatingLocked: (locked) => ipcRenderer.send("floating:set-locked", locked),
  setIgnoreMouseEvents: (ignore, options) => ipcRenderer.send("floating:set-ignore-mouse", ignore, options),
  sendPlaybackCommand: (command) => ipcRenderer.send("playback:command", command),
  onFloatingClosed: (callback) => {
    ipcRenderer.on("floating:closed", () => callback());
  },
  onFloatingLine: (callback) => {
    ipcRenderer.on("floating:line", (_event, payload) => callback(payload));
  },
  onFloatingLocked: (callback) => {
    ipcRenderer.on("floating:locked", (_event, locked) => callback(locked));
  },
  onPlaybackCommand: (callback) => {
    ipcRenderer.on("playback:command", (_event, command) => callback(command));
  },
  onApplyVisuals: (callback) => {
    ipcRenderer.on("floating:apply-visuals", (_event, settings) => callback(settings));
  },
  previewFloatingVisuals: (settings) => ipcRenderer.send("floating:preview-visuals", settings),
  startTranscription: (track, options) =>
    ipcRenderer.invoke("transcription:start", { track, options }),
  cancelTranscription: () => ipcRenderer.invoke("transcription:cancel"),
  onTranscriptionProgress: (callback) => {
    ipcRenderer.on("transcription:progress", (_event, msg) => callback(msg));
  },
  loadSettings: () => ipcRenderer.invoke("settings:load"),
  saveSettings: (settings) => ipcRenderer.invoke("settings:save", settings),
  clearCache: () => ipcRenderer.invoke("cache:clear"),
  getAppDataPath: () => ipcRenderer.invoke("app:get-data-path"),
  alignLyrics: (payload) => ipcRenderer.invoke("lyrics:align", payload),
  listModels: () => ipcRenderer.invoke("models:list"),
  downloadModel: (modelId) => ipcRenderer.invoke("models:download", modelId),
  cancelModelDownload: () => ipcRenderer.invoke("models:cancel-download"),
  deleteModel: (modelId) => ipcRenderer.invoke("models:delete", modelId),
  onModelDownloadProgress: (callback) => {
    ipcRenderer.on("models:download-progress", (_event, msg) => callback(msg));
  },
  removeModelDownloadProgressListener: () => {
    ipcRenderer.removeAllListeners("models:download-progress");
  },
  checkCudaStatus: () => ipcRenderer.invoke("cuda:status"),
  downloadCudaPack: () => ipcRenderer.invoke("cuda:download"),
  cancelCudaDownload: () => ipcRenderer.invoke("cuda:cancel-download"),
  deleteCudaPack: () => ipcRenderer.invoke("cuda:delete"),
  onCudaDownloadProgress: (callback) => {
    ipcRenderer.on("cuda:download-progress", (_event, msg) => callback(msg));
  },
  removeCudaDownloadProgressListener: () => {
    ipcRenderer.removeAllListeners("cuda:download-progress");
  },
  getVocalModelStatus: () => ipcRenderer.invoke("vocal-model:status"),
  downloadVocalModel: () => ipcRenderer.invoke("vocal-model:download"),
  cancelVocalModelDownload: () => ipcRenderer.invoke("vocal-model:cancel-download"),
  deleteVocalModel: () => ipcRenderer.invoke("vocal-model:delete"),
  onVocalModelDownloadProgress: (callback) => {
    ipcRenderer.on("vocal-model:download-progress", (_event, msg) => callback(msg));
  },
  removeVocalModelDownloadProgressListener: () => {
    ipcRenderer.removeAllListeners("vocal-model:download-progress");
  },
  minimizeWindow: () => ipcRenderer.invoke("window:minimize"),
  toggleMaximizeWindow: () => ipcRenderer.invoke("window:toggle-maximize"),
  closeWindow: () => ipcRenderer.invoke("window:close"),
  onWindowMaximizedChanged: (callback) => {
    ipcRenderer.on("window:maximized-changed", (_event, isMaximized) => callback(isMaximized));
  },
});
