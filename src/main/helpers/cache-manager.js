const { app } = require("electron");
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const { loadLyricsFromSources } = require("../services/lyrics-sources");
const {
  LYRICS_SOURCE,
  isEmbeddedAudioSource,
  isPlainOnlyLyricsSource,
  summarizeForcedAlignmentIssues,
  describeLibraryLyricsStatus
} = require("../../shared/lyrics-core");

// 가사 RAM 인메모리 캐시
const lyricsRamCache = new Map();

function getTrackCacheKey(track) {
  const identity = `${track.path}|${track.size}|${track.modifiedMs}`;
  return crypto.createHash("sha1").update(identity).digest("hex");
}

function getCacheDir() {
  return path.join(app.getPath("userData"), "lyrics-cache");
}

async function ensureCacheDir() {
  await fs.mkdir(getCacheDir(), { recursive: true });
}

function isSafeCacheKey(key) {
  return typeof key === "string" && /^[a-zA-Z0-9._-]{1,128}$/.test(key) && !key.includes("..");
}

function getCachePath(cacheKey) {
  if (!isSafeCacheKey(cacheKey)) {
    throw new Error("invalid_cache_key");
  }
  const baseDir = path.resolve(getCacheDir());
  const target = path.resolve(baseDir, `${cacheKey}.json`);
  if (!target.startsWith(baseDir + path.sep)) {
    throw new Error("invalid_cache_key");
  }
  return target;
}

async function loadLyricsCache(track) {
  if (!isSafeCacheKey(track?.cacheKey)) {
    return null;
  }

  // 0순위: RAM 캐시 확인 (0ms)
  if (lyricsRamCache.has(track.cacheKey)) {
    return lyricsRamCache.get(track.cacheKey);
  }

  let cached = null;
  // 1순위: JSON 캐시
  try {
    const raw = await fs.readFile(getCachePath(track.cacheKey), "utf8");
    cached = JSON.parse(raw);
  } catch (err) {
    if (err.code !== "ENOENT") {
      console.warn(`[Cache] Cache read error: ${err.message}`);
    }
  }

  // 캐시가 이미 존재하고 유효하다면 로드 작업을 건너뛰고 즉시 반환
  if (cached?.lyrics?.length > 0) {
    if (typeof cached.hasEmbeddedLyrics !== "boolean") {
      // 불리언 플래그가 없으면 1회 판별하여 보존
      const source = cached.metadata?.source;
      if (isEmbeddedAudioSource(source)) {
        cached.hasEmbeddedLyrics = true;
      } else if (track.path) {
        try {
          const emb = await loadLyricsFromSources(track.path);
          cached.hasEmbeddedLyrics = Boolean(emb && isEmbeddedAudioSource(emb.source));
        } catch {
          cached.hasEmbeddedLyrics = false;
        }
      } else {
        cached.hasEmbeddedLyrics = false;
      }
    }
    if (cached.embeddedPlainLyrics?.length > 0 && !cached.plainLyricsSource) {
      cached.plainLyricsSource = cached.metadata?.source === LYRICS_SOURCE.USER_PLAIN
        ? LYRICS_SOURCE.USER_PLAIN
        : (cached.hasEmbeddedLyrics
          ? LYRICS_SOURCE.EMBEDDED_PLAIN
          : LYRICS_SOURCE.LRCLIB_CACHED);
    }
    lyricsRamCache.set(track.cacheKey, cached);
    return cached;
  }

  // 캐시가 없으면 음원 파일 내장 가사(LRC 또는 평문) 및 외부 .lrc/.txt 파일 확인
  let embeddedInfo = null;
  if (track.path) {
    try {
      embeddedInfo = await loadLyricsFromSources(track.path);
    } catch (err) {
      console.warn(`[Cache] loadLyricsFromSources failed: ${err.message}`);
    }
  }

  // 내장/외부 가사 소스 활용
  if (embeddedInfo) {
    const isEmbeddedSource = isEmbeddedAudioSource(embeddedInfo.source);
    const result = {
      lyrics: embeddedInfo.lyrics,
      syncOffset: 0,
      hasEmbeddedLyrics: isEmbeddedSource,
      metadata: { source: embeddedInfo.source }
    };
    if (isPlainOnlyLyricsSource(embeddedInfo.source)) {
      result.embeddedPlainLyrics = embeddedInfo.lyrics.map(l => l.text);
      result.plainLyricsSource = embeddedInfo.source;
    }
    lyricsRamCache.set(track.cacheKey, result);
    return result;
  }

  lyricsRamCache.set(track.cacheKey, null);
  return null;
}

async function saveLyricsCache(payload) {
  if (!payload?.track?.cacheKey) {
    return { ok: false, error: "missing_track_identity" };
  }
  if (!isSafeCacheKey(payload.track.cacheKey)) {
    return { ok: false, error: "invalid_cache_key" };
  }

  await ensureCacheDir();
  let existing = lyricsRamCache.get(payload.track.cacheKey);
  if (existing === undefined) {
    try {
      const raw = await fs.readFile(getCachePath(payload.track.cacheKey), "utf8");
      existing = JSON.parse(raw);
    } catch {
      existing = null;
    }
  }
  const isEmbeddedSource = isEmbeddedAudioSource(payload.metadata?.source);
  const hasEmbeddedLyrics = typeof payload.hasEmbeddedLyrics === "boolean"
    ? payload.hasEmbeddedLyrics
    : (typeof existing?.hasEmbeddedLyrics === "boolean" ? existing.hasEmbeddedLyrics : isEmbeddedSource);
  const plainLyricsSource = payload.plainLyricsSource || (
    payload.embeddedPlainLyrics
      ? (existing?.plainLyricsSource || (
        payload.metadata?.source === LYRICS_SOURCE.USER_PLAIN
          ? LYRICS_SOURCE.USER_PLAIN
          : (isEmbeddedSource ? LYRICS_SOURCE.EMBEDDED_PLAIN : null)
      ))
      : null
  );

  const syncReviewed = typeof payload.syncReviewed === "boolean"
    ? payload.syncReviewed
    : Boolean(existing?.syncReviewed);

  const cachePayload = {
    version: 1,
    track: payload.track,
    lyrics: payload.lyrics || [],
    syncOffset: Number(payload.syncOffset) || 0,
    embeddedPlainLyrics: payload.embeddedPlainLyrics || null,
    plainLyricsSource,
    hasEmbeddedLyrics: hasEmbeddedLyrics,
    syncReviewed,
    metadata: {
      source: payload.metadata?.source || LYRICS_SOURCE.LOCAL,
      updatedAt: new Date().toISOString()
    }
  };

  // RAM 캐시 실시간 업데이트
  lyricsRamCache.set(payload.track.cacheKey, cachePayload);

  // 축소된 JSON 포맷으로 저장하여 파일 용량 및 파싱 시간 절감
  await fs.writeFile(getCachePath(payload.track.cacheKey), JSON.stringify(cachePayload), "utf8");
  return { ok: true };
}

async function deleteTrackCache(track) {
  if (!track?.cacheKey) {
    return { ok: false, error: "missing_track_identity" };
  }
  if (!isSafeCacheKey(track.cacheKey)) {
    return { ok: false, error: "invalid_cache_key" };
  }

  lyricsRamCache.delete(track.cacheKey);
  const cachePath = getCachePath(track.cacheKey);
  try {
    await fs.unlink(cachePath);
    return { ok: true };
  } catch (err) {
    if (err.code === "ENOENT") {
      return { ok: true }; // 캐시 파일이 이미 존재하지 않으면 성공으로 간주
    }
    return { ok: false, error: err.message };
  }
}

async function clearLyricsCache() {
  lyricsRamCache.clear();
  try {
    const dir = getCacheDir();
    const files = await fs.readdir(dir).catch(() => []);
    await Promise.all(files.map((f) => fs.unlink(path.join(dir, f)).catch(() => {})));
    return { ok: true, cleared: files.length };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function getLyricsCacheStatuses(cacheKeys) {
  if (!Array.isArray(cacheKeys) || cacheKeys.length === 0) {
    return {};
  }

  const uniqueKeys = [...new Set(cacheKeys.filter((k) => isSafeCacheKey(k)))];
  const statuses = {};

  await Promise.all(
    uniqueKeys.map(async (cacheKey) => {
      let cached = lyricsRamCache.has(cacheKey) ? lyricsRamCache.get(cacheKey) : undefined;
      if (cached === undefined) {
        try {
          const raw = await fs.readFile(getCachePath(cacheKey), "utf8");
          cached = JSON.parse(raw);
        } catch {
          cached = null;
        }
      }

      if (!cached) {
        statuses[cacheKey] = describeLibraryLyricsStatus();
        return;
      }

      const lyrics = Array.isArray(cached.lyrics) ? cached.lyrics : [];
      const lyricsSource = cached.metadata?.source || null;
      const plainLyricsCount = Array.isArray(cached.embeddedPlainLyrics) ? cached.embeddedPlainLyrics.length : 0;
      const syncReviewed = Boolean(cached.syncReviewed);
      const issueSummary =
        lyricsSource === LYRICS_SOURCE.FORCED_ALIGN && !syncReviewed && lyrics.length > 0
          ? summarizeForcedAlignmentIssues(lyrics, lyricsSource, syncReviewed)
          : null;

      statuses[cacheKey] = describeLibraryLyricsStatus({
        lyricsCount: lyrics.length,
        lyricsSource,
        plainLyricsCount,
        isLowConfidence: Boolean(issueSummary?.hasIssues),
        syncReviewed,
        unresolvedIssueCount: issueSummary?.unresolvedCount || 0,
        issueSeverity: issueSummary?.severity || "none"
      });
    })
  );

  return statuses;
}

module.exports = {
  isSafeCacheKey,
  getTrackCacheKey,
  getCacheDir,
  ensureCacheDir,
  getCachePath,
  loadLyricsCache,
  saveLyricsCache,
  getLyricsCacheStatuses,
  deleteTrackCache,
  clearLyricsCache
};
