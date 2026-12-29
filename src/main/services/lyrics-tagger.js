/**
 * lyrics-tagger.js
 *
 * ffmpeg 스트림 복사(-c copy)를 이용하여 오디오 재인코딩 없이
 * 음원 파일(MP3, FLAC, M4A 등) 메타데이터에 가사를 비파괴적으로 내장(Embed)합니다.
 */

const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { resolveFfmpeg } = require("./transcription-worker");
const { serializeLrc } = require("../../shared/lyrics-core");

const ALLOWED_AUDIO_EXTENSIONS = new Set([".mp3", ".flac", ".m4a", ".wav", ".ogg", ".aac", ".opus", ".webm"]);
const LONG_LYRICS_CLI_THRESHOLD = 8000;

function escapeFfmetadataValue(val) {
  return String(val || "")
    .replace(/\\/g, "\\\\")
    .replace(/=/g, "\\=")
    .replace(/;/g, "\\;")
    .replace(/#/g, "\\#")
    .replace(/\r?\n/g, "\\\n");
}

function readExistingFfmetadata(ffmpegBin, filePath) {
  return new Promise((resolve) => {
    const proc = spawn(
      ffmpegBin,
      ["-i", filePath, "-f", "ffmetadata", "-"],
      { stdio: ["ignore", "pipe", "ignore"], windowsHide: true }
    );
    proc.stdout.setEncoding("utf8");
    let stdout = "";
    proc.stdout.on("data", (chunk) => { stdout += chunk; });
    proc.on("close", (code) => {
      if (code === 0 && stdout.trim().startsWith(";FFMETADATA")) {
        resolve(stdout);
      } else {
        resolve(";FFMETADATA1\n");
      }
    });
    proc.on("error", () => resolve(";FFMETADATA1\n"));
  });
}

function stripLyricMetadataKeys(ffmetadataText) {
  const lines = String(ffmetadataText || ";FFMETADATA1\n").split(/\r?\n/);
  const filtered = [];
  let skipping = false;
  let inSection = false;
  for (const line of lines) {
    if (/^\[(CHAPTER|STREAM)\]\s*$/i.test(line)) {
      skipping = false;
      inSection = true;
      filtered.push(line);
      continue;
    }
    if (inSection) {
      filtered.push(line);
      continue;
    }
    if (skipping) {
      const endsWithOddBackslash = /(?<!\\)(?:\\\\)*\\$/.test(line);
      if (!endsWithOddBackslash) skipping = false;
      continue;
    }
    const match = line.match(/^([^=]+)=/);
    if (match) {
      const key = match[1].trim().toLowerCase();
      if (key === "lyrics" || key === "unsynchronizedlyrics") {
        skipping = /(?<!\\)(?:\\\\)*\\$/.test(line);
        continue;
      }
    }
    filtered.push(line);
  }
  return filtered.join("\n").trimEnd() + "\n";
}

function insertGlobalLyricsIntoFfmetadata(ffmetadataText, lrcText) {
  const cleaned = stripLyricMetadataKeys(ffmetadataText);
  const escaped = escapeFfmetadataValue(lrcText);
  const lyricsBlock = `LYRICS=${escaped}\nlyrics=${escaped}\nUNSYNCHRONIZEDLYRICS=${escaped}\n`;
  const lines = cleaned.split(/\r?\n/);
  const sectionIdx = lines.findIndex((line) => /^\[(CHAPTER|STREAM)\]\s*$/i.test(line));
  if (sectionIdx === -1) {
    return `${cleaned}${lyricsBlock}`;
  }
  const head = lines.slice(0, sectionIdx).join("\n").trimEnd();
  const tail = lines.slice(sectionIdx).join("\n").trimEnd();
  const safeHead = head ? `${head}\n` : ";FFMETADATA1\n";
  return `${safeHead}${lyricsBlock}${tail}\n`;
}

/**
 * 원본 파일을 먼저 삭제하지 않는 3단계 백업 교체:
 * 1) 원본 -> 백업 rename (재생 락 상태면 여기서 실패해 원본 100% 보존)
 * 2) 임시 -> 원본 rename (실패 시 백업 -> 원본 즉시 복원, 복원 실패 시 백업 유지)
 * 3) 백업 삭제
 */
async function replaceFileSafely(filePath, tempFilePath, fsOps = fs) {
  const dir = path.dirname(filePath);
  const ext = path.extname(filePath);
  const backupFilePath = path.join(dir, `.backup_embed_${Date.now()}_${process.pid}${ext}`);

  try {
    await fsOps.rename(filePath, backupFilePath);
  } catch (backupErr) {
    await fsOps.unlink(tempFilePath).catch(() => {});
    return { ok: false, error: `file_in_use_or_locked: ${backupErr.message}` };
  }

  try {
    await fsOps.rename(tempFilePath, filePath);
  } catch (replaceErr) {
    try {
      await fsOps.rename(backupFilePath, filePath);
    } catch (restoreErr) {
      // 복원 실패 시 유일한 원본 백업을 절대 삭제하지 않음
      return { ok: false, error: `file_replace_failed_backup_kept: ${restoreErr.message}` };
    }
    await fsOps.unlink(tempFilePath).catch(() => {});
    return { ok: false, error: `file_replace_failed: ${replaceErr.message}` };
  }

  await fsOps.unlink(backupFilePath).catch(() => {});
  return { ok: true };
}

async function embedLyricsToAudio(filePath, lyrics, syncOffset = 0) {
  if (typeof filePath !== "string" || !filePath.trim()) {
    return { ok: false, error: "unsupported_audio_format" };
  }
  const ext = path.extname(filePath).toLowerCase();
  if (!ALLOWED_AUDIO_EXTENSIONS.has(ext)) {
    return { ok: false, error: "unsupported_audio_format" };
  }
  if (!Array.isArray(lyrics) || lyrics.length === 0) {
    return { ok: false, error: "no_lyrics_to_embed" };
  }

  let ffmpegBin;
  try {
    ffmpegBin = resolveFfmpeg();
  } catch (err) {
    return { ok: false, error: `ffmpeg_not_found: ${err.message}` };
  }

  // LRC 텍스트 직렬화
  const lrcText = serializeLrc(lyrics, syncOffset);
  if (!lrcText || !lrcText.trim()) {
    return { ok: false, error: "empty_lrc_text" };
  }

  const dir = path.dirname(filePath);
  const tempFilePath = path.join(dir, `.temp_embed_${Date.now()}_${process.pid}${ext}`);
  let metaFilePath = null;
  let ffmpegArgs;

  if (lrcText.length > LONG_LYRICS_CLI_THRESHOLD) {
    const existing = await readExistingFfmetadata(ffmpegBin, filePath);
    const nextMeta = insertGlobalLyricsIntoFfmetadata(existing, lrcText);
    metaFilePath = path.join(os.tmpdir(), `alp_ffmeta_${Date.now()}_${process.pid}.txt`);
    try {
      await fs.writeFile(metaFilePath, nextMeta, "utf8");
    } catch (err) {
      return { ok: false, error: `metadata_write_failed: ${err.message}` };
    }
    ffmpegArgs = [
      "-y",
      "-i", filePath,
      "-i", metaFilePath,
      "-map", "0",
      "-map_metadata", "1",
      "-c", "copy",
      tempFilePath
    ];
  } else {
    ffmpegArgs = [
      "-y",
      "-i", filePath,
      "-c", "copy",
      "-metadata", `LYRICS=${lrcText}`,
      "-metadata", `lyrics=${lrcText}`,
      "-metadata", `UNSYNCHRONIZEDLYRICS=${lrcText}`,
      tempFilePath
    ];
  }

  return new Promise((resolve) => {
    const cleanupMeta = () => (metaFilePath ? fs.unlink(metaFilePath).catch(() => {}) : Promise.resolve());

    // FFmpeg 명령 실행 (-c copy 오디오 재인코딩 방지)
    const proc = spawn(ffmpegBin, ffmpegArgs, { stdio: ["ignore", "ignore", "pipe"], windowsHide: true });

    let stderr = "";
    proc.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    proc.on("close", async (code) => {
      try {
        if (code === 0) {
          const replaceRes = await replaceFileSafely(filePath, tempFilePath);
          if (replaceRes.ok) {
            resolve({ ok: true, lrcText });
          } else {
            resolve(replaceRes);
          }
        } else {
          await fs.unlink(tempFilePath).catch(() => {});
          resolve({ ok: false, error: `ffmpeg_failed (code ${code}): ${stderr.slice(-200)}` });
        }
      } finally {
        await cleanupMeta();
      }
    });

    proc.on("error", async (err) => {
      await fs.unlink(tempFilePath).catch(() => {});
      await cleanupMeta();
      resolve({ ok: false, error: err.message });
    });
  });
}

module.exports = {
  ALLOWED_AUDIO_EXTENSIONS,
  insertGlobalLyricsIntoFfmetadata,
  replaceFileSafely,
  embedLyricsToAudio
};
