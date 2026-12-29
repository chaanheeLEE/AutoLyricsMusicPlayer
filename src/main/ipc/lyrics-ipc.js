const fsDefault = require("node:fs/promises");
const path = require("node:path");
const { IPC_CHANNELS } = require("./channels");

const ALLOWED_AUDIO_EXTENSIONS = new Set([".mp3", ".flac", ".m4a", ".wav", ".ogg", ".aac", ".opus", ".webm"]);

function resolveExportDefaultPath(payload, extension) {
  const ext = extension === "vtt" ? "vtt" : "lrc";
  const trackPath = typeof payload?.trackPath === "string" ? payload.trackPath.trim() : "";
  if (trackPath) {
    const parsed = path.parse(trackPath);
    if (parsed.name) {
      return parsed.dir ? path.join(parsed.dir, `${parsed.name}.${ext}`) : `${parsed.name}.${ext}`;
    }
  }

  const trackFileName = typeof payload?.trackFileName === "string" ? payload.trackFileName.trim() : "";
  if (trackFileName) {
    const parsed = path.parse(trackFileName);
    if (parsed.name) {
      return `${parsed.name}.${ext}`;
    }
  }

  const rawTitle = typeof payload?.trackTitle === "string" ? payload.trackTitle : "";
  const safeTitle = rawTitle.replace(/[<>:"/\\|?*]+/g, "_").trim();
  return `${safeTitle || "lyrics"}.${ext}`;
}

/**
 * 가사 캐시, 내보내기(.lrc/.vtt), 음원 태그 임베딩 IPC 핸들러를 등록합니다.
 */
function registerLyricsIpc({
  ipcMain,
  dialog,
  windowManager,
  cacheManager,
  lyricsTagger,
  serializeLrc,
  serializeVtt,
  fs = fsDefault
}) {
  ipcMain.handle(IPC_CHANNELS.LYRICS_CACHE_LOAD, async (_event, track) => {
    return await cacheManager.loadLyricsCache(track);
  });

  ipcMain.handle(IPC_CHANNELS.LYRICS_CACHE_SAVE, async (_event, payload) => {
    return await cacheManager.saveLyricsCache(payload);
  });

  ipcMain.handle(IPC_CHANNELS.LYRICS_CACHE_STATUS_BATCH, async (_event, cacheKeys) => {
    return await cacheManager.getLyricsCacheStatuses(cacheKeys);
  });

  ipcMain.handle(IPC_CHANNELS.LYRICS_CACHE_DELETE_TRACK, async (_event, track) => {
    return await cacheManager.deleteTrackCache(track);
  });

  ipcMain.handle(IPC_CHANNELS.LYRICS_EXPORT, async (_event, payload) => {
    const mainWindow = windowManager.getMainWindow();
    const lyrics = payload?.lyrics;
    const format = payload?.format;
    const syncOffset = Number(payload?.syncOffset) || 0;

    if (!Array.isArray(lyrics) || lyrics.length === 0) {
      return { ok: false, error: "no_lyrics" };
    }

    const extension = format === "vtt" ? "vtt" : "lrc";
    const result = await dialog.showSaveDialog(mainWindow, {
      title: `Export ${extension.toUpperCase()}`,
      defaultPath: resolveExportDefaultPath(payload, extension),
      filters: [{ name: extension.toUpperCase(), extensions: [extension] }]
    });

    if (result.canceled || !result.filePath) {
      return { ok: false, cancelled: true };
    }

    const contents = extension === "vtt" ? serializeVtt(lyrics, syncOffset) : serializeLrc(lyrics, syncOffset);
    try {
      await fs.writeFile(result.filePath, contents, "utf8");
      return { ok: true, filePath: result.filePath };
    } catch (err) {
      return { ok: false, error: err?.message || "export_write_failed" };
    }
  });

  ipcMain.handle(IPC_CHANNELS.LYRICS_EMBED_TO_FILE, async (_event, payload) => {
    const trackPath = payload?.trackPath || payload?.track?.path;
    const lyrics = payload?.lyrics || [];
    const syncOffset = Number(payload?.syncOffset) || 0;

    if (typeof trackPath !== "string" || !trackPath.trim()) {
      return { ok: false, error: "no_track_path" };
    }
    if (!ALLOWED_AUDIO_EXTENSIONS.has(path.extname(trackPath).toLowerCase())) {
      return { ok: false, error: "unsupported_audio_format" };
    }
    if (!Array.isArray(lyrics) || lyrics.length === 0) {
      return { ok: false, error: "no_lyrics" };
    }

    const res = await lyricsTagger.embedLyricsToAudio(trackPath, lyrics, syncOffset);
    if (res.ok && payload?.track) {
      const hasValidTimestamps = lyrics.some((l) => Number(l?.start) > 0 || Number(l?.end) > 0);
      const embeddedSource = hasValidTimestamps ? "embedded_lrc" : "embedded_plain";
      await cacheManager.saveLyricsCache({
        track: payload.track,
        lyrics,
        syncOffset,
        hasEmbeddedLyrics: true,
        embeddedPlainLyrics: lyrics.map((l) => (typeof l === "string" ? l : l.text)),
        plainLyricsSource: embeddedSource === "embedded_plain" ? "embedded_plain" : null,
        metadata: { source: embeddedSource, updatedAt: new Date().toISOString() }
      });
    }
    return res;
  });
}

module.exports = {
  registerLyricsIpc,
  resolveExportDefaultPath
};
