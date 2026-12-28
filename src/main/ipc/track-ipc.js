const fsDefault = require("node:fs/promises");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { IPC_CHANNELS } = require("./channels");

function parseTrackPayload(payload) {
  return {
    filePath: typeof payload === "string" ? payload : payload?.path,
    cacheKey: typeof payload === "object" && payload !== null ? payload.cacheKey : null
  };
}

/**
 * 로컬 오디오 파일 경로로부터 트랙 객체(메타데이터·캐시키 포함)를 생성합니다.
 */
async function createTrackObject(filePath, { fs = fsDefault, cacheManager, mediaHelper }) {
  try {
    const stats = await fs.stat(filePath);
    const fileName = path.basename(filePath);
    const baseTrack = {
      path: filePath,
      url: pathToFileURL(filePath).toString(),
      fileName,
      title: fileName,
      size: stats.size,
      modifiedMs: stats.mtimeMs,
      albumArt: null
    };
    const cacheKey = cacheManager.getTrackCacheKey(baseTrack);
    const metadata = await mediaHelper.extractTrackMetadata(filePath, cacheKey).catch(() => null);
    return {
      ...baseTrack,
      ...(metadata || {}),
      cacheKey
    };
  } catch {
    return null;
  }
}

/**
 * 트랙 열기·앨범아트·메타데이터·프리페치 IPC 핸들러를 등록합니다.
 */
function registerTrackIpc({ ipcMain, dialog, windowManager, cacheManager, mediaHelper, fs = fsDefault }) {
  ipcMain.handle(IPC_CHANNELS.TRACK_OPEN, async () => {
    const mainWindow = windowManager.getMainWindow();
    const result = await dialog.showOpenDialog(mainWindow, {
      title: "Open audio file(s)",
      properties: ["openFile", "multiSelections"],
      filters: [
        { name: "Audio", extensions: ["mp3", "wav", "flac", "m4a", "aac", "ogg", "opus"] },
        { name: "All Files", extensions: ["*"] }
      ]
    });

    if (result.canceled || result.filePaths.length === 0) {
      return [];
    }

    const tracks = (await Promise.all(
      result.filePaths.map((filePath) => createTrackObject(filePath, { fs, cacheManager, mediaHelper }))
    )).filter(Boolean);

    return tracks;
  });

  ipcMain.handle(IPC_CHANNELS.TRACK_GET_ALBUM_ART, async (_event, payload) => {
    const { filePath, cacheKey } = parseTrackPayload(payload);
    if (!filePath) return null;
    try {
      return await mediaHelper.extractAlbumArt(filePath, cacheKey);
    } catch {
      return null;
    }
  });

  ipcMain.handle(IPC_CHANNELS.TRACK_GET_METADATA, async (_event, payload) => {
    const { filePath, cacheKey } = parseTrackPayload(payload);
    if (!filePath) return null;
    try {
      return await mediaHelper.extractTrackMetadata(filePath, cacheKey);
    } catch {
      return null;
    }
  });

  ipcMain.handle(IPC_CHANNELS.TRACK_PREFETCH, async (_event, track) => {
    if (!track?.path) return false;
    try {
      await Promise.all([
        cacheManager.loadLyricsCache(track),
        mediaHelper.extractAlbumArt(track.path, track.cacheKey),
        mediaHelper.extractTrackMetadata(track.path, track.cacheKey)
      ]);
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle(IPC_CHANNELS.TRACK_CHECK_EXISTS, async (_event, payload) => {
    const { filePath } = parseTrackPayload(payload);
    if (!filePath) {
      return { exists: false, code: "MISSING_PATH" };
    }
    try {
      await fs.stat(filePath);
      return { exists: true };
    } catch (err) {
      return { exists: false, code: err?.code || "ENOENT" };
    }
  });

  ipcMain.handle(IPC_CHANNELS.TRACK_RELOCATE, async (_event, payload) => {
    const mainWindow = windowManager.getMainWindow();
    const oldTrack = payload && typeof payload === "object" ? payload : null;
    const dialogOptions = {
      title: "유실된 음원 파일 다시 찾기",
      properties: ["openFile"],
      filters: [
        { name: "Audio", extensions: ["mp3", "wav", "flac", "m4a", "aac", "ogg", "opus"] },
        { name: "All Files", extensions: ["*"] }
      ]
    };
    if (oldTrack?.path) {
      dialogOptions.defaultPath = path.dirname(oldTrack.path);
    }

    const result = await dialog.showOpenDialog(mainWindow, dialogOptions);
    if (result.canceled || !result.filePaths?.length) {
      return { ok: false, cancelled: true };
    }

    const newTrack = await createTrackObject(result.filePaths[0], { fs, cacheManager, mediaHelper });
    if (!newTrack) {
      return { ok: false, error: "stat_failed" };
    }

    if (oldTrack?.cacheKey && newTrack.cacheKey !== oldTrack.cacheKey) {
      try {
        const oldCache = await cacheManager.loadLyricsCache(oldTrack);
        if (oldCache?.lyrics?.length > 0) {
          const existingNewCache = await cacheManager.loadLyricsCache(newTrack);
          if (!existingNewCache?.lyrics?.length) {
            await cacheManager.saveLyricsCache({
              track: newTrack,
              lyrics: oldCache.lyrics,
              syncOffset: oldCache.syncOffset || 0,
              embeddedPlainLyrics: oldCache.embeddedPlainLyrics || null,
              plainLyricsSource: oldCache.plainLyricsSource || null,
              hasEmbeddedLyrics: oldCache.hasEmbeddedLyrics,
              syncReviewed: Boolean(oldCache.syncReviewed),
              metadata: oldCache.metadata || { source: "local" }
            });
          }
        }
      } catch (err) {
        console.warn("[Track] Failed to migrate cache on track relocate:", err.message);
      }
    }

    return { ok: true, track: newTrack };
  });
}

module.exports = {
  createTrackObject,
  registerTrackIpc
};
