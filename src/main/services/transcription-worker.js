"use strict";

const { spawn, execFile, execFileSync } = require("node:child_process");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { createCancelledError } = require("../helpers/download-helper");

let TRANSCRIBE_SCRIPT = path.join(__dirname, "transcribe.py");
if (TRANSCRIBE_SCRIPT.includes("app.asar")) {
  TRANSCRIBE_SCRIPT = TRANSCRIBE_SCRIPT.replace("app.asar", "app.asar.unpacked");
}

let cachedFfmpegPath = null;

/** Resolve ffmpeg binary — PATH first, then winget fallback on Windows. */
function resolveFfmpeg() {
  if (cachedFfmpegPath) {
    return cachedFfmpegPath;
  }

  const { existsSync } = require("node:fs");
  const packedFfmpeg = path.join(process.resourcesPath || "", "bin", "ffmpeg.exe");
  if (existsSync(packedFfmpeg)) {
    cachedFfmpegPath = packedFfmpeg;
    return packedFfmpeg;
  }

  const devFfmpeg = path.join(__dirname, "..", "..", "..", "bin", "win32", "ffmpeg.exe");
  if (existsSync(devFfmpeg)) {
    cachedFfmpegPath = devFfmpeg;
    return devFfmpeg;
  }

  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    cachedFfmpegPath = "ffmpeg";
    return "ffmpeg";
  } catch {
    // Winget installs under AppData on Windows
    if (process.platform === "win32") {
      const wingetBase = path.join(
        os.homedir(),
        "AppData", "Local", "Microsoft", "WinGet", "Packages"
      );
      // Glob-style: find any Gyan.FFmpeg_* dir
      try {
        const { readdirSync } = require("node:fs");
        const entries = readdirSync(wingetBase);
        for (const entry of entries) {
          if (entry.startsWith("Gyan.FFmpeg")) {
            const candidate = path.join(wingetBase, entry);
            // Search one level deep for bin/ffmpeg.exe
            const sub = readdirSync(candidate);
            for (const s of sub) {
              const bin = path.join(candidate, s, "bin", "ffmpeg.exe");
              try {
                require("node:fs").accessSync(bin);
                cachedFfmpegPath = bin;
                return bin;
              } catch { /* skip */ }
            }
          }
        }
      } catch { /* ignore */ }
    }
    throw new Error(
      "ffmpeg not found in PATH or default install locations.\n" +
      "Please install ffmpeg: https://ffmpeg.org/download.html\n" +
      "Then restart the app."
    );
  }
}

function hasFasterWhisper(pythonCmd) {
  try {
    execFileSync(pythonCmd, ["-c", "import faster_whisper"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

let cachedPythonPath = null;

/** Resolve python binary — dedicated lyrics_player conda env first, then PATH, then common conda/venv locations. */
function resolvePython() {
  if (cachedPythonPath) {
    return cachedPythonPath;
  }
  const { existsSync } = require("node:fs");
  const condaRoots = [
    path.join(os.homedir(), "miniconda3"),
    path.join(os.homedir(), "anaconda3"),
    path.join(os.homedir(), "Miniconda3"),
    path.join(os.homedir(), "Anaconda3"),
    path.join(os.homedir(), "AppData", "Local", "miniconda3"),
    path.join(os.homedir(), "AppData", "Local", "anaconda3"),
    path.join("C:\\", "ProgramData", "miniconda3"),
    path.join("C:\\", "ProgramData", "anaconda3"),
  ];
  const dedicatedEnvs = condaRoots.map((root) => path.join(root, "envs", "lyrics_player", "python.exe"));
  for (const envPy of dedicatedEnvs) {
    if (existsSync(envPy) && hasFasterWhisper(envPy)) {
      cachedPythonPath = envPy;
      return envPy;
    }
  }
  for (const cmd of ["python", "python3"]) {
    if (hasFasterWhisper(cmd)) {
      cachedPythonPath = cmd;
      return cmd;
    }
  }
  const candidates = [
    ...condaRoots.map((root) => path.join(root, "python.exe")),
    path.join(os.homedir(), "AppData", "Local", "Programs", "Python", "Python312", "python.exe"),
    path.join(os.homedir(), "AppData", "Local", "Programs", "Python", "Python311", "python.exe"),
    path.join(os.homedir(), "AppData", "Local", "Programs", "Python", "Python310", "python.exe"),
  ];
  for (const c of candidates) {
    if (existsSync(c) && hasFasterWhisper(c)) {
      cachedPythonPath = c;
      return c;
    }
  }
  throw new Error(
    "python with faster-whisper not found.\n" +
    "Please ensure Python is installed and faster-whisper is available:\n" +
    "  pip install faster-whisper"
  );
}

function runFfmpeg(ffmpegBin, args, onSpawn = null) {
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegBin, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    if (typeof onSpawn === "function") {
      onSpawn(proc);
    }

    proc.stderr.setEncoding("utf8");
    let stderr = "";
    proc.stderr.on("data", (chunk) => { stderr += chunk; });

    proc.on("close", (code) => {
      if (code === 0) {
        resolve();
      } else {
        const err = new Error(`ffmpeg exited with code ${code}:\n${stderr.slice(-500)}`);
        err.exitCode = code;
        reject(err);
      }
    });

    proc.on("error", (err) => {
      if (err.code === "ENOENT") {
        reject(new Error("ffmpeg not found. Please install ffmpeg and restart the app."));
      } else {
        reject(err);
      }
    });
  });
}

/**
 * Convert audio to 16kHz mono WAV using ffmpeg.
 * @param {string} inputPath
 * @param {string} outputPath
 * @returns {Promise<void>}
 */
async function convertAudio(inputPath, outputPath, stereo44k = false, onSpawn = null) {
  const ffmpegBin = resolveFfmpeg();
  const sampleRate = stereo44k ? "44100" : "16000";
  const channels = stereo44k ? "2" : "1";
  await runFfmpeg(ffmpegBin, [
    "-y",
    "-i", inputPath,
    "-vn",
    "-ar", sampleRate,
    "-ac", channels,
    "-f", "wav",
    outputPath,
  ], onSpawn);
}

function terminateChildProcess(proc) {
  if (!proc || proc.killed) return;
  if (process.platform === "win32" && proc.pid) {
    try {
      execFile("taskkill", ["/PID", String(proc.pid), "/T", "/F"], { windowsHide: true }, () => {});
    } catch { /* ignore */ }
  }
  try {
    proc.kill("SIGTERM");
  } catch { /* ignore */ }
}

/**
 * Start a transcription job.
 *
 * @param {object} track  - Track object with at least { path }
 * @param {object} options - { model?: string, language?: string }
 * @param {function} onProgress - Called with { stage, percent?, type, ... } for each event
 * @returns {{ cancel: () => void, promise: Promise<Array> }}
 */
function startTranscription(track, options, onProgress) {
  const { existsSync } = require("node:fs");
  const model = options?.model || "base";
  const whisperDevice = options?.whisperDevice || "auto";
  const language = options?.language || null;
  const initialPrompt = options?.initialPrompt || null;
  const beamSize = options?.beamSize !== undefined ? options.beamSize : 2;
  const lineGap = Number(options?.lineGap);
  const vocalModelPath = options?.vocalModelPath || null;
  const debugTracePath = typeof options?.debugTracePath === "string" && options.debugTracePath.trim()
    ? options.debugTracePath.trim()
    : null;
  const collectMetrics = Boolean(options?.collectMetrics);
  const alignLyricsLines = Array.isArray(options?.alignLyricsLines)
    ? options.alignLyricsLines.map((line) => String(line || "").trim()).filter(Boolean)
    : [];
  const useVocalIsolation = Boolean(
    options?.vocalIsolation && vocalModelPath && existsSync(vocalModelPath)
  );
  const tmpId = crypto.randomBytes(6).toString("hex");
  const tmpWav = path.join(os.tmpdir(), `alp_${tmpId}.wav`);
  const tmpAlignFile = alignLyricsLines.length > 0
    ? path.join(os.tmpdir(), `alp_align_${tmpId}.json`)
    : null;

  let cancelled = false;
  let activeProc = null;

  const safeOnProgress = (msg) => {
    if (!cancelled && typeof onProgress === "function") {
      onProgress(msg);
    }
  };

  async function unlinkWithRetry(filePath) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await fs.unlink(filePath);
        return;
      } catch (err) {
        if (err?.code === "ENOENT") return;
        if ((err?.code === "EBUSY" || err?.code === "EPERM") && attempt < 2) {
          await new Promise((r) => setTimeout(r, 150));
          continue;
        }
        return;
      }
    }
  }

  async function cleanup() {
    await unlinkWithRetry(tmpWav);
    if (tmpAlignFile) {
      await unlinkWithRetry(tmpAlignFile);
    }
  }

  const promise = (async () => {
    if (cancelled) {
      throw createCancelledError();
    }

    // --- Stage 1: converting ---
    safeOnProgress({ type: "progress", stage: "converting", percent: 0 });

    try {
      await convertAudio(track.path, tmpWav, useVocalIsolation, (proc) => {
        activeProc = proc;
        if (cancelled) {
          terminateChildProcess(proc);
        }
      });
    } catch (err) {
      await cleanup();
      if (cancelled) {
        throw createCancelledError();
      }
      safeOnProgress({ type: "error", stage: "converting", message: err.message });
      throw err;
    } finally {
      activeProc = null;
    }

    if (cancelled) {
      await cleanup();
      throw createCancelledError();
    }

    // --- Stage 2: transcribing ---
    safeOnProgress({ type: "progress", stage: "transcribing", percent: 0.1 });

    const lines = [];

    try {
      if (tmpAlignFile) {
        await fs.writeFile(tmpAlignFile, JSON.stringify(alignLyricsLines), "utf8");
      }

      await new Promise((resolve, reject) => {
        const packedTranscribe = process.resourcesPath
          ? path.join(process.resourcesPath, "bin", "transcribe.exe")
          : "";
        const devTranscribe = path.join(__dirname, "..", "..", "..", "bin", "win32", "transcribe.exe");

        let cmd, args;
        if (packedTranscribe && existsSync(packedTranscribe)) {
          cmd = packedTranscribe;
          args = [tmpWav, "--model", model];
        } else {
          try {
            cmd = resolvePython();
            args = [TRANSCRIBE_SCRIPT, tmpWav, "--model", model];
          } catch (pyErr) {
            if (existsSync(devTranscribe)) {
              console.warn("[Transcription Worker] Python faster-whisper unavailable in dev mode, falling back to bin/win32/transcribe.exe");
              cmd = devTranscribe;
              args = [tmpWav, "--model", model];
            } else {
              throw pyErr;
            }
          }
        }
        args.push("--device", whisperDevice);
        if (language) args.push("--language", language);
        if (initialPrompt) args.push("--initial_prompt", initialPrompt);
        if (beamSize) args.push("--beam_size", String(beamSize));
        if (Number.isFinite(lineGap) && lineGap > 0) args.push("--line_gap", String(lineGap));
        if (useVocalIsolation) args.push("--vocal_model", vocalModelPath);
        if (tmpAlignFile) args.push("--align_lyrics_file", tmpAlignFile);
        if (debugTracePath) args.push("--debug_trace", debugTracePath);
        if (collectMetrics) args.push("--collect_metrics");

        const proc = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
        activeProc = proc;
        if (cancelled) {
          terminateChildProcess(proc);
        }

        proc.stdout.setEncoding("utf8");
        proc.stderr.setEncoding("utf8");
        let stderrBuf = "";
        let stdoutBuf = "";
        let lastPythonError = null;
        proc.stderr.on("data", (chunk) => { stderrBuf += chunk; });

        const processStdoutLine = (raw) => {
          const trimmed = raw.trim();
          if (!trimmed) return;
          let msg;
          try { msg = JSON.parse(trimmed); } catch { return; }

          if (msg.type === "info") {
            console.log(`[Transcription Worker] ${msg.message}`);
          }

          if (msg.type === "error") {
            lastPythonError = msg.message;
          }

          if (msg.type === "segment") {
            const segItem = {
              id: msg.id,
              start: msg.start,
              end: msg.end,
              text: msg.text,
              confidence: msg.confidence ?? 0.9,
            };
            if (Array.isArray(msg.words) && msg.words.length > 0) {
              segItem.words = msg.words;
            }
            lines.push(segItem);
          }
          // forward all events to caller
          safeOnProgress(msg);
        };

        proc.stdout.on("data", (chunk) => {
          if (cancelled) return;
          stdoutBuf += chunk.toString();
          const rawLines = stdoutBuf.split("\n");
          stdoutBuf = rawLines.pop() || "";
          for (const raw of rawLines) {
            processStdoutLine(raw);
          }
        });

        proc.on("close", (code) => {
          if (!cancelled && stdoutBuf.trim()) {
            processStdoutLine(stdoutBuf);
            stdoutBuf = "";
          }
          activeProc = null;
          if (cancelled) {
            reject(createCancelledError());
          } else if (code === 0) {
            resolve();
          } else {
            // Write stderr & lastPythonError to OS temp dir (safe in read-only Windows Program Files installs)
            const logPath = path.join(os.tmpdir(), "alp_transcribe_error.log");
            fs.writeFile(logPath, `Exit Code: ${code}\n\nPython Error:\n${lastPythonError || "None"}\n\nStderr:\n${stderrBuf}\n`)
              .catch((writeErr) => console.error("Failed to write transcribe_error.log:", writeErr));
            
            reject(new Error(
              lastPythonError || `transcription process exited with code ${code}.\n${stderrBuf.slice(-400)}`
            ));
          }
        });

        proc.on("error", (err) => {
          activeProc = null;
          if (cancelled) {
            reject(createCancelledError());
          } else if (err.code === "ENOENT") {
            reject(new Error("python not found. Please ensure Python is installed and in PATH."));
          } else {
            reject(err);
          }
        });
      });
    } finally {
      activeProc = null;
      await cleanup();
    }

    if (cancelled) {
      throw createCancelledError();
    }

    safeOnProgress({ type: "progress", stage: "saving", percent: 1 });
    return lines;
  })();

  return {
    promise,
    cancel() {
      cancelled = true;
      terminateChildProcess(activeProc);
    },
  };
}

module.exports = { startTranscription, resolveFfmpeg, resolvePython, terminateChildProcess, hasFasterWhisper };
