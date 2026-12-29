const fsDefault = require("node:fs/promises");
const { IPC_CHANNELS } = require("./channels");
const {
  LYRICS_SOURCE,
  normalizePlainLyricsLines,
  summarizeForcedAlignmentIssues
} = require("../../shared/lyrics-core");

/**
 * Layer 1: 로컬 강제 정렬에 사용할 평문 가사 확보 (전달된 평문 가사 우선 -> LRCLIB 선조회).
 */
async function resolvePlainLyricsForSync({ track, options, signal, onProgress, scraper }) {
  const providedLines = normalizePlainLyricsLines(options.alignLyricsLines);
  if (options.skipForcedAlign) {
    return {
      alignLyricsLines: [],
      plainLyricsSource: options.plainLyricsSource || null,
      officialLyricsLines: null,
      lrclibMissed: false
    };
  }
  if (providedLines.length > 0) {
    return {
      alignLyricsLines: providedLines,
      plainLyricsSource: options.plainLyricsSource || null,
      officialLyricsLines: null,
      lrclibMissed: false
    };
  }

  const hasTrackQueryMeta = Boolean(String(track?.title || track?.fileName || "").trim());
  const allowPreLookup = options.lrclibPreLookup !== false && hasTrackQueryMeta;
  if (!allowPreLookup) {
    return {
      alignLyricsLines: [],
      plainLyricsSource: null,
      officialLyricsLines: null,
      lrclibMissed: false
    };
  }

  onProgress({
    type: "progress",
    stage: "align_scraping",
    percent: 0.05
  });

  const preLookupTimeoutMs = Number(options.lrclibPreLookupTimeoutMs) > 0
    ? Number(options.lrclibPreLookupTimeoutMs)
    : 6000;
  const preLookupController = new AbortController();
  const onParentAbort = () => preLookupController.abort();
  if (signal) {
    if (signal.aborted) {
      preLookupController.abort();
    } else {
      signal.addEventListener("abort", onParentAbort, { once: true });
    }
  }
  const timer = setTimeout(() => preLookupController.abort(), preLookupTimeoutMs);

  try {
    const activeScraper = scraper || require("../services/lyrics-scraper");
    const rawText = await activeScraper.scrapeLyrics(track, [], null, {
      signal: preLookupController.signal,
      timeoutMs: Math.min(5000, preLookupTimeoutMs),
      strictMetadataMatch: true
    });
    const scrapedLines = normalizePlainLyricsLines(rawText);
    if (scrapedLines.length > 0) {
      return {
        alignLyricsLines: scrapedLines,
        plainLyricsSource: LYRICS_SOURCE.LRCLIB_CACHED,
        officialLyricsLines: scrapedLines,
        lrclibMissed: false
      };
    }
    return {
      alignLyricsLines: [],
      plainLyricsSource: null,
      officialLyricsLines: null,
      lrclibMissed: true
    };
  } catch (err) {
    if (signal?.aborted) {
      throw err;
    }
    console.warn(`[Transcription] LRCLIB pre-lookup missed/failed; falling back to Whisper STT: ${err.message}`);
    return {
      alignLyricsLines: [],
      plainLyricsSource: null,
      officialLyricsLines: null,
      lrclibMissed: true
    };
  } finally {
    clearTimeout(timer);
    if (signal) {
      signal.removeEventListener("abort", onParentAbort);
    }
  }
}

/**
 * 음성 인식(Whisper/Gemini STT) 및 AI 가사 정합 IPC 핸들러를 등록합니다.
 * 활성 작업 상태(activeTranscriptionJob, activeAlignController)를 클로저로 격리 관리합니다.
 */
function registerTranscriptionIpc({
  ipcMain,
  windowManager,
  startTranscription,
  vocalModelManager,
  lyricsAligner,
  lyricsScraper = null,
  transcribeAudioWithGemini = null,
  fs = fsDefault
}) {
  let activeTranscriptionJob = null;
  let activeAlignController = null;
  let startSeq = 0;

  function cancelAllActiveJobs() {
    startSeq += 1;
    if (activeTranscriptionJob) {
      activeTranscriptionJob.cancel();
      activeTranscriptionJob = null;
    }
    if (activeAlignController) {
      activeAlignController.abort();
      activeAlignController = null;
    }
  }

  ipcMain.handle(IPC_CHANNELS.TRANSCRIPTION_START, async (_event, payload) => {
    const mainWindow = windowManager.getMainWindow();
    cancelAllActiveJobs();
    const myStartSeq = ++startSeq;

    const track = payload?.track;
    const options = payload?.options || {};
    const jobId = options.jobId ?? null;

    const sendJobProgress = (jobRef, msg) => {
      if (activeTranscriptionJob === jobRef && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(IPC_CHANNELS.TRANSCRIPTION_PROGRESS, { ...msg, jobId });
      }
    };

    if (typeof track?.path !== "string" || !track.path.trim()) {
      return { ok: false, error: "missing_track_path" };
    }

    try {
      await fs.stat(track.path);
    } catch (err) {
      if (err?.code === "ENOENT") {
        return {
          ok: false,
          errorCode: "file_not_found",
          error: "원본 음원 파일을 찾을 수 없습니다."
        };
      }
      return {
        ok: false,
        errorCode: err?.code || "stat_failed",
        error: "음원 파일에 접근할 수 없습니다."
      };
    }

    if (myStartSeq !== startSeq) {
      return { ok: false, cancelled: true, error: "cancelled" };
    }

    if (options.sttEngine === "gemini" && !options.forcedAlignOnly) {
      const apiKey = options.geminiApiKey;
      if (!apiKey || !apiKey.trim()) {
        return { ok: false, error: "missing_api_key" };
      }

      const abortController = new AbortController();
      const jobRef = {
        cancel() {
          abortController.abort();
        }
      };
      activeTranscriptionJob = jobRef;

      try {
        sendJobProgress(jobRef, {
          type: "progress",
          stage: "gemini_uploading",
          percent: 0.2
        });

        if (abortController.signal.aborted) {
          return { ok: false, cancelled: true, error: "cancelled" };
        }

        const transcribeFn = transcribeAudioWithGemini || require("../services/gemini-service").transcribeAudioWithGemini;

        sendJobProgress(jobRef, {
          type: "progress",
          stage: "gemini_transcribing",
          percent: 0.5
        });

        const lines = await transcribeFn(
          apiKey,
          track.path,
          track.duration,
          options.geminiModel || "gemini-3.5-flash-lite",
          {
            signal: abortController.signal,
            language: options.language || null
          }
        );

        if (abortController.signal.aborted) {
          return { ok: false, cancelled: true, error: "cancelled" };
        }

        sendJobProgress(jobRef, {
          type: "progress",
          stage: "saving",
          percent: 1.0
        });

        return { ok: true, lyrics: lines, source: LYRICS_SOURCE.GEMINI };
      } catch (err) {
        if (err?.cancelled || err?.message === "cancelled" || abortController.signal.aborted) {
          return { ok: false, cancelled: true, error: "cancelled" };
        }
        return { ok: false, error: err.message };
      } finally {
        if (activeTranscriptionJob === jobRef) {
          activeTranscriptionJob = null;
        }
      }
    }

    const abortController = new AbortController();
    let jobCancelled = false;
    const jobHolder = {
      job: null,
      cancel() {
        jobCancelled = true;
        abortController.abort();
        if (this.job) {
          this.job.cancel();
        }
      }
    };
    activeTranscriptionJob = jobHolder;

    let resolvedPlain;
    try {
      resolvedPlain = await resolvePlainLyricsForSync({
        track,
        options,
        signal: abortController.signal,
        onProgress: (msg) => {
          if (!jobCancelled) {
            sendJobProgress(jobHolder, msg);
          }
        },
        scraper: lyricsScraper
      });
    } catch (err) {
      if (activeTranscriptionJob === jobHolder) {
        activeTranscriptionJob = null;
      }
      if (jobCancelled || abortController.signal.aborted || err?.cancelled || err?.message === "cancelled") {
        return { ok: false, cancelled: true, error: "cancelled" };
      }
      return { ok: false, error: err.message };
    }

    if (jobCancelled || abortController.signal.aborted) {
      if (activeTranscriptionJob === jobHolder) {
        activeTranscriptionJob = null;
      }
      return { ok: false, cancelled: true, error: "cancelled" };
    }

    // Layer 2: 로컬 강제 정렬 vs 일반 Whisper STT 실행
    const useForcedAlign = resolvedPlain.alignLyricsLines.length > 0;
    if (options.forcedAlignOnly && !useForcedAlign) {
      if (activeTranscriptionJob === jobHolder) {
        activeTranscriptionJob = null;
      }
      return {
        ok: false,
        skipped: true,
        reason: "no_plain_lyrics",
        error: "강제 정렬할 가사 텍스트가 없습니다."
      };
    }
    const workerOptions = { ...options };
    delete workerOptions.debugTracePath;
    delete workerOptions.collectMetrics;
    delete workerOptions.forcedAlignOnly;
    if (useForcedAlign) {
      workerOptions.alignLyricsLines = resolvedPlain.alignLyricsLines;
      // ADR-02: 강제 정렬 시에는 보컬 분리 자동 우회 (0.008s 차이 대비 2배 속도 저하 방지)
      workerOptions.vocalIsolation = false;
      delete workerOptions.vocalModelPath;
    } else {
      delete workerOptions.alignLyricsLines;
      if (workerOptions.vocalIsolation) {
        let vocalStatus;
        try {
          vocalStatus = await vocalModelManager.getVocalModelStatus();
        } catch (err) {
          if (activeTranscriptionJob === jobHolder) {
            activeTranscriptionJob = null;
          }
          return { ok: false, error: err?.message || "vocal_status_failed" };
        }
        if (jobCancelled || abortController.signal.aborted) {
          if (activeTranscriptionJob === jobHolder) {
            activeTranscriptionJob = null;
          }
          return { ok: false, cancelled: true, error: "cancelled" };
        }
        if (vocalStatus.installed) {
          workerOptions.vocalModelPath = vocalStatus.modelPath;
        } else {
          workerOptions.vocalIsolation = false;
        }
      }
    }

    return new Promise((resolve) => {
      try {
        jobHolder.job = startTranscription(track, workerOptions, (msg) => {
          if (!jobCancelled) {
            sendJobProgress(jobHolder, msg);
          }
        });
      } catch (err) {
        if (activeTranscriptionJob === jobHolder) {
          activeTranscriptionJob = null;
        }
        resolve({ ok: false, error: err?.message || "transcription_start_failed" });
        return;
      }

      jobHolder.job.promise
        .then((lines) => {
          if (activeTranscriptionJob === jobHolder) {
            activeTranscriptionJob = null;
          }
          if (jobCancelled || abortController.signal.aborted) {
            resolve({ ok: false, cancelled: true, error: "cancelled" });
            return;
          }
          const source = useForcedAlign ? LYRICS_SOURCE.FORCED_ALIGN : LYRICS_SOURCE.WHISPER;
          const alignmentQuality = useForcedAlign
            ? summarizeForcedAlignmentIssues(lines, LYRICS_SOURCE.FORCED_ALIGN, false).quality
            : null;
          resolve({
            ok: true,
            lyrics: lines,
            source,
            officialLyricsLines: resolvedPlain.officialLyricsLines,
            plainLyricsSource: resolvedPlain.plainLyricsSource,
            lrclibMissed: Boolean(resolvedPlain.lrclibMissed),
            alignmentQuality
          });
        })
        .catch((err) => {
          if (activeTranscriptionJob === jobHolder) {
            activeTranscriptionJob = null;
          }
          if (jobCancelled || abortController.signal.aborted || err?.cancelled || err?.message === "cancelled") {
            resolve({ ok: false, cancelled: true, error: "cancelled" });
            return;
          }
          resolve({ ok: false, error: err.message });
        });
    });
  });

  ipcMain.handle(IPC_CHANNELS.TRANSCRIPTION_CANCEL, () => {
    cancelAllActiveJobs();
    return { ok: true };
  });

  ipcMain.handle(IPC_CHANNELS.LYRICS_ALIGN, async (_event, payload) => {
    const mainWindow = windowManager.getMainWindow();
    if (activeAlignController) {
      activeAlignController.abort();
      activeAlignController = null;
    }

    const abortController = new AbortController();
    activeAlignController = abortController;
    const jobId = payload?.jobId ?? null;

    try {
      return await lyricsAligner.alignAndInterpolateLyrics(payload, {
        signal: abortController.signal,
        onProgress: (msg) => {
          if (
            !abortController.signal.aborted &&
            activeAlignController === abortController &&
            mainWindow &&
            !mainWindow.isDestroyed()
          ) {
            mainWindow.webContents.send(IPC_CHANNELS.TRANSCRIPTION_PROGRESS, { ...msg, jobId });
          }
        }
      });
    } finally {
      if (activeAlignController === abortController) {
        activeAlignController = null;
      }
    }
  });

  return {
    cancelAllActiveJobs
  };
}

module.exports = {
  registerTranscriptionIpc
};
