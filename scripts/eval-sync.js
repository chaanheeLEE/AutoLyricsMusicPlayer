"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { parseLrc, parseFfmetadata, parseRawLyricsText } = require("../src/main/services/lyrics-sources");
const { calculateBigramSimilarity } = require("../src/main/services/lyrics-scraper");
const { resolveFfmpeg } = require("../src/main/services/transcription-worker");
const { evaluateForcedAlignmentQuality } = require("../src/shared/lyrics-core");

const AUDIO_EXTS = new Set([".mp3", ".wav", ".flac", ".m4a", ".aac", ".ogg", ".opus"]);
const LYRICS_EXTS = new Set([".lrc", ".vtt", ".json"]);

function roundMetric(val, digits = 4) {
  if (!Number.isFinite(val)) return null;
  return Number(val.toFixed(digits));
}

function parseVttTimestampToSeconds(tsStr) {
  const parts = String(tsStr || "").trim().replace(",", ".").split(":");
  if (parts.length === 2) {
    const minutes = Number(parts[0]);
    const seconds = Number(parts[1]);
    return Number.isFinite(minutes) && Number.isFinite(seconds) ? minutes * 60 + seconds : NaN;
  }
  if (parts.length === 3) {
    const hours = Number(parts[0]);
    const minutes = Number(parts[1]);
    const seconds = Number(parts[2]);
    return Number.isFinite(hours) && Number.isFinite(minutes) && Number.isFinite(seconds)
      ? hours * 3600 + minutes * 60 + seconds
      : NaN;
  }
  return NaN;
}

/**
 * Parse WebVTT cues into standardized lyric objects with explicit start/end times.
 */
function parseVtt(vttText) {
  const blocks = String(vttText || "").replace(/\r\n/g, "\n").trim().split(/\n{2,}/);
  const cues = [];

  for (const block of blocks) {
    const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0 || /^WEBVTT\b/i.test(lines[0])) continue;

    const arrowIdx = lines.findIndex((l) => l.includes("-->"));
    if (arrowIdx === -1) continue;

    const timingParts = lines[arrowIdx].split("-->");
    if (timingParts.length < 2) continue;

    const start = parseVttTimestampToSeconds(timingParts[0]);
    const endRaw = timingParts[1].trim().split(/\s+/)[0];
    const end = parseVttTimestampToSeconds(endRaw);
    const text = lines.slice(arrowIdx + 1).join(" ").trim();

    if (Number.isFinite(start) && Number.isFinite(end) && text) {
      cues.push({
        id: `vtt_${String(cues.length + 1).padStart(3, "0")}`,
        start,
        end,
        text,
      });
    }
  }

  return cues;
}

/**
 * Load lyric timing data from .lrc, .vtt, or .json files.
 */
function loadLyricsDocument(filePath) {
  const raw = fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
  const ext = path.extname(filePath).toLowerCase();

  if (ext === ".vtt") {
    return { lyrics: parseVtt(raw), hasExplicitEnd: true, metrics: null };
  }

  if (ext === ".json") {
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.lyrics) ? parsed.lyrics : []);
    const lyrics = list
      .filter((item) => item && Number.isFinite(Number(item.start)))
      .map((item, idx) => ({
        id: item.id || `json_${String(idx + 1).padStart(3, "0")}`,
        start: Number(item.start),
        end: Number.isFinite(Number(item.end)) ? Number(item.end) : null,
        text: String(item.text || "").trim(),
      }));
    const explicitEnds = lyrics.length > 0 && lyrics.every((item) => item.end !== null);
    return {
      lyrics,
      hasExplicitEnd: Boolean(!Array.isArray(parsed) && parsed?.hasExplicitEnd) || explicitEnds,
      metrics: (!Array.isArray(parsed) && parsed?.metrics) ? parsed.metrics : null,
    };
  }

  return { lyrics: parseLrc(raw), hasExplicitEnd: false, metrics: null };
}

function normalizeEvalText(text) {
  return String(text || "").toLowerCase().replace(/[\s.,!?'"()\[\]-]+/g, "");
}

function hasNumericConfidence(line) {
  return (
    line?.confidence !== undefined &&
    line?.confidence !== null &&
    line?.confidence !== "" &&
    Number.isFinite(Number(line.confidence))
  );
}

/**
 * Compute character error rate (CER) between normalized reference and predicted lyric texts.
 */
function computeCer(referenceLines, predictedLines) {
  const refStr = (Array.isArray(referenceLines) ? referenceLines : [])
    .map((line) => normalizeEvalText(line?.text))
    .join("");
  if (refStr.length === 0) return null;

  const predStr = (Array.isArray(predictedLines) ? predictedLines : [])
    .map((line) => normalizeEvalText(line?.text))
    .join("");

  const n = refStr.length;
  const m = predStr.length;
  let prev = new Uint32Array(m + 1);
  let curr = new Uint32Array(m + 1);
  for (let j = 0; j <= m; j += 1) prev[j] = j;

  for (let i = 1; i <= n; i += 1) {
    curr[0] = i;
    const rc = refStr.charCodeAt(i - 1);
    for (let j = 1; j <= m; j += 1) {
      const cost = rc === predStr.charCodeAt(j - 1) ? 0 : 1;
      const del = prev[j] + 1;
      const ins = curr[j - 1] + 1;
      const sub = prev[j - 1] + cost;
      curr[j] = Math.min(del, ins, sub);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }

  return roundMetric(prev[m] / n, 4);
}

/**
 * Count predicted lyric lines placed inside non-vocal intro/interlude/outro zones
 * derived from reference timestamps.
 */
function countNonVocalHallucinations(referenceLines, predictedLines, options = {}) {
  const ref = Array.isArray(referenceLines)
    ? referenceLines.filter((line) => Number.isFinite(Number(line?.start)))
    : [];
  const pred = Array.isArray(predictedLines) ? predictedLines : [];
  if (ref.length === 0) return { count: 0, zoneCount: 0 };

  const minGapSec = Number.isFinite(Number(options.minGapSec)) ? Number(options.minGapSec) : 8.0;
  const margin = Number.isFinite(Number(options.margin)) ? Number(options.margin) : 2.0;
  const trackDuration = Number.isFinite(Number(options.trackDuration)) ? Number(options.trackDuration) : null;

  const refIntervals = ref.map((line, idx) => {
    const start = Number(line.start);
    const hasEnd = Number.isFinite(Number(line.end)) && Number(line.end) > start;
    let endEst;
    if (hasEnd) {
      endEst = Number(line.end);
    } else if (idx < ref.length - 1) {
      endEst = Math.min(Number(ref[idx + 1].start), start + 6.0);
    } else if (trackDuration !== null) {
      endEst = Math.min(trackDuration, start + 6.0);
    } else {
      endEst = start + 6.0;
    }
    return { start, end: Math.max(start, endEst) };
  });

  const zones = [];
  if (refIntervals[0].start >= minGapSec && refIntervals[0].start - margin > 0) {
    zones.push([0, refIntervals[0].start - margin]);
  }
  for (let i = 0; i < refIntervals.length - 1; i += 1) {
    const gap = refIntervals[i + 1].start - refIntervals[i].end;
    if (gap >= minGapSec) {
      const zStart = refIntervals[i].end + margin;
      const zEnd = refIntervals[i + 1].start - margin;
      if (zEnd > zStart) zones.push([zStart, zEnd]);
    }
  }
  const lastEnd = refIntervals[refIntervals.length - 1].end;
  if (trackDuration !== null && trackDuration - lastEnd >= minGapSec) {
    const zStart = lastEnd + margin;
    if (trackDuration > zStart) zones.push([zStart, trackDuration]);
  }

  if (zones.length === 0) return { count: 0, zoneCount: 0 };

  let count = 0;
  for (const p of pred) {
    const pStart = Number(p?.start);
    if (!Number.isFinite(pStart)) continue;
    const inZone = zones.some(([zStart, zEnd]) => pStart >= zStart && pStart <= zEnd);
    if (!inZone) continue;

    let minDist = Infinity;
    for (const interval of refIntervals) {
      if (pStart >= interval.start && pStart <= interval.end) {
        minDist = 0;
        break;
      }
      const dist = Math.min(Math.abs(pStart - interval.start), Math.abs(pStart - interval.end));
      if (dist < minDist) minDist = dist;
    }
    if (minDist > 2.0) {
      count += 1;
    }
  }

  return { count, zoneCount: zones.length };
}

/**
 * Pair reference lyric lines with predicted lines using 1:1 pairing when aligned
 * or monotonic text-similarity DP when line counts differ (e.g., raw Whisper output).
 */
function alignEvaluationPairs(referenceLines, predictedLines) {
  const ref = Array.isArray(referenceLines) ? referenceLines : [];
  const pred = Array.isArray(predictedLines) ? predictedLines : [];
  if (ref.length === 0 || pred.length === 0) return [];

  if (ref.length === pred.length) {
    let exactOrSimilarCount = 0;
    for (let i = 0; i < ref.length; i += 1) {
      const sameNorm = normalizeEvalText(ref[i].text) === normalizeEvalText(pred[i].text);
      if (sameNorm || calculateBigramSimilarity(ref[i].text, pred[i].text) >= 0.45) {
        exactOrSimilarCount += 1;
      }
    }
    if (exactOrSimilarCount / ref.length >= 0.8) {
      return ref.map((r, idx) => ({ refIndex: idx, predIndex: idx, ref: r, pred: pred[idx] }));
    }
  }

  const n = ref.length;
  const m = pred.length;
  const dp = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  const choice = Array.from({ length: n + 1 }, () => new Uint8Array(m + 1)); // 1=match, 2=skip ref, 3=skip pred

  for (let i = 1; i <= n; i += 1) {
    choice[i][0] = 2;
  }
  for (let j = 1; j <= m; j += 1) {
    choice[0][j] = 3;
  }

  for (let i = 1; i <= n; i += 1) {
    for (let j = 1; j <= m; j += 1) {
      let bestScore = dp[i - 1][j];
      let bestOp = 2;

      if (dp[i][j - 1] > bestScore) {
        bestScore = dp[i][j - 1];
        bestOp = 3;
      }

      const sim = calculateBigramSimilarity(ref[i - 1].text, pred[j - 1].text);
      if (sim >= 0.25) {
        const posPenalty = 0.001 * Math.abs((i - 1) / Math.max(1, n) - (j - 1) / Math.max(1, m));
        const matchScore = dp[i - 1][j - 1] + sim + 0.15 - posPenalty;
        if (matchScore > bestScore) {
          bestScore = matchScore;
          bestOp = 1;
        }
      }

      dp[i][j] = bestScore;
      choice[i][j] = bestOp;
    }
  }

  const pairs = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    const op = choice[i][j];
    if (op === 1) {
      pairs.push({
        refIndex: i - 1,
        predIndex: j - 1,
        ref: ref[i - 1],
        pred: pred[j - 1],
      });
      i -= 1;
      j -= 1;
    } else if (op === 2 || j === 0) {
      i -= 1;
    } else {
      j -= 1;
    }
  }

  pairs.reverse();
  return pairs;
}

function computePercentile(sortedValues, p) {
  if (!Array.isArray(sortedValues) || sortedValues.length === 0) return null;
  if (sortedValues.length === 1) return sortedValues[0];
  const idx = Math.min(sortedValues.length - 1, Math.max(0, Math.ceil(p * sortedValues.length) - 1));
  return sortedValues[idx];
}

function averageOrNull(values, digits = 4) {
  const valid = values.filter((v) => Number.isFinite(v));
  if (valid.length === 0) return null;
  const sum = valid.reduce((acc, v) => acc + v, 0);
  return roundMetric(sum / valid.length, digits);
}

/**
 * Evaluate predicted lyric timestamps against a single track's reference lines.
 */
function evaluateTrackSync(referenceLines, predictedLines, options = {}) {
  const {
    trackName = "track",
    hasExplicitEnd = false,
    metrics = null,
    latencyMs = null,
    trackDuration = null,
    peakRssMb = null,
    peakVramMb = null,
    includeAllLines = false,
  } = options;

  const ref = Array.isArray(referenceLines) ? referenceLines : [];
  const pred = Array.isArray(predictedLines) ? predictedLines : [];
  const pairs = alignEvaluationPairs(ref, pred);

  const absStartErrors = [];
  const signedStartErrors = [];
  const absEndErrors = [];
  const lineDetails = [];
  const lineComparison = includeAllLines ? [] : null;
  let outliersGt2s = 0;
  let outliersGt5s = 0;
  let firstDriftLine = null;

  for (const pair of pairs) {
    const signedErr = pair.pred.start - pair.ref.start;
    const absErr = Math.abs(signedErr);
    signedStartErrors.push(signedErr);
    absStartErrors.push(absErr);

    if (absErr > 2.0) {
      outliersGt2s += 1;
      if (firstDriftLine === null) firstDriftLine = pair.refIndex;
    }
    if (absErr > 5.0) {
      outliersGt5s += 1;
    }

    if (hasExplicitEnd && Number.isFinite(pair.ref.end) && Number.isFinite(pair.pred.end)) {
      absEndErrors.push(Math.abs(pair.pred.end - pair.ref.end));
    }

    lineDetails.push({
      index: pair.refIndex,
      text: pair.ref.text,
      refStart: roundMetric(pair.ref.start, 3),
      predStart: roundMetric(pair.pred.start, 3),
      absError: roundMetric(absErr, 3),
      signedError: roundMetric(signedErr, 3),
    });

    if (lineComparison) {
      lineComparison.push({
        index: pair.refIndex,
        refText: pair.ref.text,
        predText: pair.pred.text,
        refStart: roundMetric(pair.ref.start, 3),
        predStart: roundMetric(pair.pred.start, 3),
        absError: roundMetric(absErr, 3),
        signedError: roundMetric(signedErr, 3),
        confidence: hasNumericConfidence(pair.pred) ? roundMetric(Number(pair.pred.confidence), 3) : null,
      });
    }
  }

  const sortedAbs = [...absStartErrors].sort((a, b) => a - b);
  const pairCount = pairs.length;
  const countWithin = (tol) => (pairCount > 0 ? roundMetric((absStartErrors.filter((e) => e <= tol).length / pairCount) * 100, 2) : null);

  lineDetails.sort((a, b) => b.absError - a.absError);

  const hasConfidence = pred.some((line) => hasNumericConfidence(line));
  let appQuality = null;
  if (hasConfidence) {
    const q = evaluateForcedAlignmentQuality(pred);
    appQuality = {
      avgConfidence: q.avgConfidence,
      lowConfidenceCount: q.lowConfidenceCount,
      zeroConfidenceCount: q.zeroConfidenceCount,
      isLowConfidence: q.isLowConfidence,
      reason: q.reason,
    };
  }

  const cer = computeCer(ref, pred);
  const nonVocalHallucinationCount = countNonVocalHallucinations(ref, pred, { trackDuration }).count;

  const result = {
    trackName,
    pairCount,
    referenceCount: ref.length,
    predictedCount: pred.length,
    lineCoverage: ref.length > 0 ? roundMetric(pairCount / ref.length, 4) : 0,
    startMae: averageOrNull(absStartErrors),
    startMedian: roundMetric(computePercentile(sortedAbs, 0.5)),
    startP90: roundMetric(computePercentile(sortedAbs, 0.9)),
    startMax: sortedAbs.length > 0 ? roundMetric(sortedAbs[sortedAbs.length - 1]) : null,
    startBias: averageOrNull(signedStartErrors),
    endMae: averageOrNull(absEndErrors),
    within03: countWithin(0.3),
    within05: countWithin(0.5),
    within10: countWithin(1.0),
    outliersGt2s,
    outliersGt5s,
    firstDriftLine,
    cer,
    nonVocalHallucinationCount,
    appQuality,
    peakRssMb: Number.isFinite(peakRssMb) ? roundMetric(peakRssMb, 1) : null,
    peakVramMb: Number.isFinite(peakVramMb) ? roundMetric(peakVramMb, 1) : null,
    worstLines: lineDetails.slice(0, 3),
    anchorMatchRate: Number.isFinite(metrics?.anchorMatchRate) ? metrics.anchorMatchRate : null,
    duplicateSplitCount: Number.isFinite(metrics?.duplicateSplitCount) ? metrics.duplicateSplitCount : 0,
    invalidatedCount: Number.isFinite(metrics?.invalidatedCount) ? metrics.invalidatedCount : 0,
    interpolatedCount: Number.isFinite(metrics?.interpolatedCount) ? metrics.interpolatedCount : 0,
    latencyMs: latencyMs ?? (Number.isFinite(metrics?.durationMs) ? metrics.durationMs : null),
  };

  if (lineComparison) {
    result.lineComparison = lineComparison;
  }

  return result;
}

/**
 * Aggregate track-level evaluation metrics into an overall benchmark summary.
 */
function aggregateEvaluation(trackResults) {
  const tracks = Array.isArray(trackResults) ? trackResults : [];
  const sumField = (key) => tracks.reduce((acc, t) => acc + (Number.isFinite(t[key]) ? t[key] : 0), 0);
  const maxOrNull = (key) => {
    const vals = tracks.map((t) => t[key]).filter((v) => Number.isFinite(v));
    return vals.length > 0 ? roundMetric(Math.max(...vals), 1) : null;
  };
  const latencies = tracks.map((t) => t.latencyMs).filter((v) => Number.isFinite(v));
  const totalLatencyMs = latencies.length > 0 ? Math.round(latencies.reduce((a, b) => a + b, 0)) : null;

  return {
    trackCount: tracks.length,
    pairCount: sumField("pairCount"),
    referenceCount: sumField("referenceCount"),
    predictedCount: sumField("predictedCount"),
    lineCoverage: averageOrNull(tracks.map((t) => t.lineCoverage)),
    startMae: averageOrNull(tracks.map((t) => t.startMae)),
    startMedian: averageOrNull(tracks.map((t) => t.startMedian)),
    startP90: averageOrNull(tracks.map((t) => t.startP90)),
    startMax: tracks.some((t) => Number.isFinite(t.startMax))
      ? roundMetric(Math.max(...tracks.filter((t) => Number.isFinite(t.startMax)).map((t) => t.startMax)))
      : null,
    startBias: averageOrNull(tracks.map((t) => t.startBias)),
    endMae: averageOrNull(tracks.map((t) => t.endMae)),
    within03: averageOrNull(tracks.map((t) => t.within03), 2),
    within05: averageOrNull(tracks.map((t) => t.within05), 2),
    within10: averageOrNull(tracks.map((t) => t.within10), 2),
    outliersGt2s: sumField("outliersGt2s"),
    outliersGt5s: sumField("outliersGt5s"),
    cer: averageOrNull(tracks.map((t) => t.cer)),
    nonVocalHallucinationCount: sumField("nonVocalHallucinationCount"),
    appWarningCount: tracks.filter((t) => t.appQuality?.isLowConfidence === true).length,
    anchorMatchRate: averageOrNull(tracks.map((t) => t.anchorMatchRate)),
    duplicateSplitCount: sumField("duplicateSplitCount"),
    invalidatedCount: sumField("invalidatedCount"),
    interpolatedCount: sumField("interpolatedCount"),
    latencyMs: totalLatencyMs,
    avgLatencyMs: latencies.length > 0 ? Math.round(totalLatencyMs / latencies.length) : null,
    peakRssMb: maxOrNull("peakRssMb"),
    peakVramMb: maxOrNull("peakVramMb"),
  };
}

function diffOrNull(curr, base, digits = 4) {
  if (!Number.isFinite(curr) || !Number.isFinite(base)) return null;
  return roundMetric(curr - base, digits);
}

/**
 * Compare baseline vs candidate benchmark JSON reports (delta = candidate - baseline).
 */
function compareReports(baselineReport, candidateReport) {
  const bSum = baselineReport?.summary || {};
  const cSum = candidateReport?.summary || {};
  const summaryDelta = {
    startMae: diffOrNull(cSum.startMae, bSum.startMae),
    startMedian: diffOrNull(cSum.startMedian, bSum.startMedian),
    startP90: diffOrNull(cSum.startP90, bSum.startP90),
    endMae: diffOrNull(cSum.endMae, bSum.endMae),
    within03: diffOrNull(cSum.within03, bSum.within03, 2),
    within05: diffOrNull(cSum.within05, bSum.within05, 2),
    within10: diffOrNull(cSum.within10, bSum.within10, 2),
    outliersGt2s: diffOrNull(cSum.outliersGt2s, bSum.outliersGt2s, 0),
    outliersGt5s: diffOrNull(cSum.outliersGt5s, bSum.outliersGt5s, 0),
    cer: diffOrNull(cSum.cer, bSum.cer),
    nonVocalHallucinationCount: diffOrNull(cSum.nonVocalHallucinationCount, bSum.nonVocalHallucinationCount, 0),
    appWarningCount: diffOrNull(cSum.appWarningCount, bSum.appWarningCount, 0),
    anchorMatchRate: diffOrNull(cSum.anchorMatchRate, bSum.anchorMatchRate),
    duplicateSplitCount: diffOrNull(cSum.duplicateSplitCount, bSum.duplicateSplitCount, 0),
    invalidatedCount: diffOrNull(cSum.invalidatedCount, bSum.invalidatedCount, 0),
    latencyMs: diffOrNull(cSum.latencyMs, bSum.latencyMs, 0),
    peakRssMb: diffOrNull(cSum.peakRssMb, bSum.peakRssMb, 1),
    peakVramMb: diffOrNull(cSum.peakVramMb, bSum.peakVramMb, 1),
  };

  const bTracks = new Map((baselineReport?.tracks || []).map((t) => [t.trackName, t]));
  const trackDeltas = [];
  for (const cTrack of candidateReport?.tracks || []) {
    const bTrack = bTracks.get(cTrack.trackName);
    if (!bTrack) continue;
    trackDeltas.push({
      trackName: cTrack.trackName,
      baseStartMae: bTrack.startMae,
      currStartMae: cTrack.startMae,
      deltaStartMae: diffOrNull(cTrack.startMae, bTrack.startMae),
      baseWithin05: bTrack.within05,
      currWithin05: cTrack.within05,
      deltaWithin05: diffOrNull(cTrack.within05, bTrack.within05, 2),
    });
  }

  return {
    baselineMeta: baselineReport?.meta || {},
    candidateMeta: candidateReport?.meta || {},
    baselineSummary: bSum,
    candidateSummary: cSum,
    summaryDelta,
    trackDeltas,
  };
}

function fmtNum(val, suffix = "", digits = 3) {
  if (!Number.isFinite(val)) return "-";
  return `${val.toFixed(digits)}${suffix}`;
}

function fmtDelta(val, suffix = "", digits = 3) {
  if (!Number.isFinite(val)) return "-";
  const sign = val > 0 ? "+" : "";
  return `${sign}${val.toFixed(digits)}${suffix}`;
}

function fmtIntOrDash(val) {
  if (!Number.isFinite(val)) return "-";
  return String(Math.round(val));
}

function fmtMemPair(rss, vram) {
  const rssText = Number.isFinite(rss) ? `${rss.toFixed(0)}MB` : "-";
  const vramText = Number.isFinite(vram) ? `${vram.toFixed(0)}MB` : "-";
  return `${rssText}/${vramText}`;
}

function formatEvaluationMarkdown(report) {
  const s = report?.summary || {};
  const lines = [
    "### Sync Accuracy Benchmark Report",
    "",
    `- **Tracks**: ${s.trackCount ?? 0} (${s.pairCount ?? 0}/${s.referenceCount ?? 0} lines matched, coverage ${fmtNum((s.lineCoverage ?? 0) * 100, "%", 1)})`,
    `- **Start MAE / Median / P90 / Max**: ${fmtNum(s.startMae, "s")} / ${fmtNum(s.startMedian, "s")} / ${fmtNum(s.startP90, "s")} / ${fmtNum(s.startMax, "s")} (Bias ${fmtDelta(s.startBias, "s")})`,
    `- **End MAE**: ${fmtNum(s.endMae, "s")} | **Within ±0.3s / ±0.5s / ±1.0s**: ${fmtNum(s.within03, "%", 1)} / ${fmtNum(s.within05, "%", 1)} / ${fmtNum(s.within10, "%", 1)}`,
    `- **Outliers (>2s / >5s)**: ${fmtIntOrDash(s.outliersGt2s)} / ${fmtIntOrDash(s.outliersGt5s)} | **CER**: ${fmtNum(s.cer, "", 4)} | **Halluc**: ${fmtIntOrDash(s.nonVocalHallucinationCount)} | **AppWarn**: ${fmtIntOrDash(s.appWarningCount)}/${s.trackCount ?? 0}`,
    `- **Anchor Match Rate**: ${s.anchorMatchRate !== null ? fmtNum(s.anchorMatchRate * 100, "%", 1) : "-"} | **Split Duplicate**: ${s.duplicateSplitCount ?? 0} | **Invalidated**: ${s.invalidatedCount ?? 0} | **Latency**: ${s.latencyMs !== null ? `${s.latencyMs}ms` : "-"} | **RAM/VRAM**: ${fmtMemPair(s.peakRssMb, s.peakVramMb)}`,
  ];

  const tracks = report?.tracks || [];
  if (tracks.length > 0) {
    lines.push(
      "",
      "| Track | Pairs | Start MAE | Median | P90 | ±0.5s | >2s/>5s | CER | Halluc | AppWarn | RAM/VRAM | Latency |",
      "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |"
    );
    for (const t of tracks) {
      const warnLabel = t.appQuality ? (t.appQuality.isLowConfidence ? `Y(${t.appQuality.reason || "warn"})` : "N") : "-";
      lines.push(
        `| ${t.trackName} | ${t.pairCount}/${t.referenceCount} | ${fmtNum(t.startMae, "s")} | ${fmtNum(t.startMedian, "s")} | ${fmtNum(t.startP90, "s")} | ${fmtNum(t.within05, "%", 1)} | ${fmtIntOrDash(t.outliersGt2s)}/${fmtIntOrDash(t.outliersGt5s)} | ${fmtNum(t.cer, "", 4)} | ${fmtIntOrDash(t.nonVocalHallucinationCount)} | ${warnLabel} | ${fmtMemPair(t.peakRssMb, t.peakVramMb)} | ${t.latencyMs !== null ? `${t.latencyMs}ms` : "-"} |`
      );
    }
  }

  return `${lines.join("\n")}\n`;
}

function formatComparisonMarkdown(comparison) {
  const b = comparison.baselineSummary;
  const c = comparison.candidateSummary;
  const d = comparison.summaryDelta;

  const lines = [
    "### Benchmark A/B Comparison",
    "",
    "| Metric | Baseline | Current | Delta |",
    "| :--- | :---: | :---: | :---: |",
    `| Start MAE | ${fmtNum(b.startMae, "s")} | ${fmtNum(c.startMae, "s")} | ${fmtDelta(d.startMae, "s")} |`,
    `| Median Error | ${fmtNum(b.startMedian, "s")} | ${fmtNum(c.startMedian, "s")} | ${fmtDelta(d.startMedian, "s")} |`,
    `| P90 Error | ${fmtNum(b.startP90, "s")} | ${fmtNum(c.startP90, "s")} | ${fmtDelta(d.startP90, "s")} |`,
    `| End MAE | ${fmtNum(b.endMae, "s")} | ${fmtNum(c.endMae, "s")} | ${fmtDelta(d.endMae, "s")} |`,
    `| Within ±0.3s | ${fmtNum(b.within03, "%", 1)} | ${fmtNum(c.within03, "%", 1)} | ${fmtDelta(d.within03, "%", 1)} |`,
    `| Within ±0.5s | ${fmtNum(b.within05, "%", 1)} | ${fmtNum(c.within05, "%", 1)} | ${fmtDelta(d.within05, "%", 1)} |`,
    `| Within ±1.0s | ${fmtNum(b.within10, "%", 1)} | ${fmtNum(c.within10, "%", 1)} | ${fmtDelta(d.within10, "%", 1)} |`,
    `| Outliers >2s | ${fmtIntOrDash(b.outliersGt2s)} | ${fmtIntOrDash(c.outliersGt2s)} | ${fmtDelta(d.outliersGt2s, "", 0)} |`,
    `| Outliers >5s | ${fmtIntOrDash(b.outliersGt5s)} | ${fmtIntOrDash(c.outliersGt5s)} | ${fmtDelta(d.outliersGt5s, "", 0)} |`,
    `| CER | ${fmtNum(b.cer, "", 4)} | ${fmtNum(c.cer, "", 4)} | ${fmtDelta(d.cer, "", 4)} |`,
    `| Halluc | ${fmtIntOrDash(b.nonVocalHallucinationCount)} | ${fmtIntOrDash(c.nonVocalHallucinationCount)} | ${fmtDelta(d.nonVocalHallucinationCount, "", 0)} |`,
    `| AppWarn | ${fmtIntOrDash(b.appWarningCount)} | ${fmtIntOrDash(c.appWarningCount)} | ${fmtDelta(d.appWarningCount, "", 0)} |`,
    `| Anchor Match Rate | ${b.anchorMatchRate !== null ? fmtNum(b.anchorMatchRate * 100, "%", 1) : "-"} | ${c.anchorMatchRate !== null ? fmtNum(c.anchorMatchRate * 100, "%", 1) : "-"} | ${d.anchorMatchRate !== null ? fmtDelta(d.anchorMatchRate * 100, "%", 1) : "-"} |`,
    `| Split Duplicate | ${b.duplicateSplitCount ?? "-"} | ${c.duplicateSplitCount ?? "-"} | ${fmtDelta(d.duplicateSplitCount, "", 0)} |`,
    `| Invalidated | ${b.invalidatedCount ?? "-"} | ${c.invalidatedCount ?? "-"} | ${fmtDelta(d.invalidatedCount, "", 0)} |`,
    `| Peak RAM (MB) | ${fmtNum(b.peakRssMb, "", 1)} | ${fmtNum(c.peakRssMb, "", 1)} | ${fmtDelta(d.peakRssMb, "", 1)} |`,
    `| Peak VRAM (MB) | ${fmtNum(b.peakVramMb, "", 1)} | ${fmtNum(c.peakVramMb, "", 1)} | ${fmtDelta(d.peakVramMb, "", 1)} |`,
    `| Total Latency | ${Number.isFinite(b.latencyMs) ? `${Math.round(b.latencyMs)}ms` : "-"} | ${Number.isFinite(c.latencyMs) ? `${Math.round(c.latencyMs)}ms` : "-"} | ${fmtDelta(d.latencyMs, "ms", 0)} |`,
  ];

  if (comparison.trackDeltas.length > 0) {
    lines.push(
      "",
      "| Track | Base MAE | Curr MAE | Δ MAE | Base ±0.5s | Curr ±0.5s | Δ ±0.5s |",
      "| :--- | :---: | :---: | :---: | :---: | :---: | :---: |"
    );
    for (const td of comparison.trackDeltas) {
      lines.push(
        `| ${td.trackName} | ${fmtNum(td.baseStartMae, "s")} | ${fmtNum(td.currStartMae, "s")} | ${fmtDelta(td.deltaStartMae, "s")} | ${fmtNum(td.baseWithin05, "%", 1)} | ${fmtNum(td.currWithin05, "%", 1)} | ${fmtDelta(td.deltaWithin05, "%", 1)} |`
      );
    }
  }

  return `${lines.join("\n")}\n`;
}

function parseCliFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) {
      flags[key] = true;
    } else {
      flags[key] = next;
      i += 1;
    }
  }
  return flags;
}

function collectBaseFileMap(dirPath, allowedExts) {
  const map = new Map();
  for (const name of fs.readdirSync(dirPath)) {
    const ext = path.extname(name).toLowerCase();
    if (!allowedExts.has(ext)) continue;
    const base = path.basename(name, ext);
    if (!map.has(base)) {
      map.set(base, path.join(dirPath, name));
    }
  }
  return map;
}

function buildReportObject(trackResults, meta = {}) {
  return {
    meta: {
      createdAt: new Date().toISOString(),
      ...meta,
    },
    summary: aggregateEvaluation(trackResults),
    tracks: trackResults,
  };
}

function evaluatePathPair(refPath, predPath) {
  const refStat = fs.statSync(refPath);
  const predStat = fs.statSync(predPath);

  if (refStat.isFile() && predStat.isFile()) {
    const refDoc = loadLyricsDocument(refPath);
    const predDoc = loadLyricsDocument(predPath);
    const trackName = path.basename(refPath, path.extname(refPath));
    return buildReportObject([
      evaluateTrackSync(refDoc.lyrics, predDoc.lyrics, {
        trackName,
        hasExplicitEnd: refDoc.hasExplicitEnd,
        metrics: predDoc.metrics,
      }),
    ]);
  }

  if (refStat.isDirectory() && predStat.isDirectory()) {
    const refMap = collectBaseFileMap(refPath, LYRICS_EXTS);
    const predMap = collectBaseFileMap(predPath, LYRICS_EXTS);
    const trackResults = [];
    for (const [base, refFile] of [...refMap.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      const predFile = predMap.get(base);
      if (!predFile) continue;
      const refDoc = loadLyricsDocument(refFile);
      const predDoc = loadLyricsDocument(predFile);
      trackResults.push(
        evaluateTrackSync(refDoc.lyrics, predDoc.lyrics, {
          trackName: base,
          hasExplicitEnd: refDoc.hasExplicitEnd,
          metrics: predDoc.metrics,
        })
      );
    }
    return buildReportObject(trackResults, { refDir: refPath, predDir: predPath });
  }

  throw new Error("--ref and --pred must both be files or both be directories.");
}

function buildOpeningPromptHint(lines) {
  if (!Array.isArray(lines) || lines.length === 0) return null;
  const hint = lines
    .map((line) => (typeof line === "string" ? line.trim() : ""))
    .filter((line) => line && !/^[\[\(].*[\]\)]$/.test(line))
    .slice(0, 4)
    .join(" ")
    .slice(0, 120)
    .trim();
  return hint || null;
}

function parseFfmpegDurationSeconds(stderrText) {
  const match = String(stderrText || "").match(/Duration:\s*(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/);
  if (!match) return null;
  const dur = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
  return Number.isFinite(dur) && dur > 0 ? dur : null;
}

function extractEmbeddedLyricsFromTags(tags) {
  for (const key of Object.keys(tags || {})) {
    const lk = key.toLowerCase();
    if (
      lk === "lyrics" ||
      lk === "\u00a9lyr" ||
      lk === "uslt" ||
      lk === "unsyncedlyrics" ||
      lk.startsWith("lyrics-")
    ) {
      const raw = tags[key];
      if (raw && raw.trim()) {
        const parsed = parseRawLyricsText(raw.trim(), {
          lrcSource: "embedded_lrc",
          plainSource: "embedded_plain",
          plainIdPrefix: "emb",
        });
        if (parsed && Array.isArray(parsed.lyrics) && parsed.lyrics.length > 0) {
          return {
            embeddedLines: parsed.lyrics.map((l) => l.text),
            plainLyricsSource: parsed.source || "embedded_plain",
          };
        }
      }
    }
  }
  return { embeddedLines: null, plainLyricsSource: null };
}

function probeAudioEmbeddedAndDuration(audioFile) {
  return new Promise((resolve) => {
    let ffmpegBin;
    try {
      ffmpegBin = resolveFfmpeg();
    } catch {
      return resolve({ duration: null, embeddedLines: null, plainLyricsSource: null });
    }

    const proc = spawn(ffmpegBin, ["-i", audioFile, "-f", "ffmetadata", "-"], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (chunk) => { stdout += chunk; });
    proc.stderr.on("data", (chunk) => { stderr += chunk; });

    proc.on("close", () => {
      const duration = parseFfmpegDurationSeconds(stderr);
      try {
        const tags = parseFfmetadata(stdout);
        const { embeddedLines, plainLyricsSource } = extractEmbeddedLyricsFromTags(tags);
        resolve({ duration, embeddedLines, plainLyricsSource });
      } catch {
        resolve({ duration, embeddedLines: null, plainLyricsSource: null });
      }
    });

    proc.on("error", () => {
      resolve({ duration: null, embeddedLines: null, plainLyricsSource: null });
    });
  });
}

function getDefaultSettingsPath() {
  const appName = "auto-lyrics-player";
  if (process.platform === "win32") {
    const appData = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
    return path.join(appData, appName, "settings.json");
  }
  if (process.platform === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support", appName, "settings.json");
  }
  const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
  return path.join(xdgConfig, appName, "settings.json");
}

function loadAppSettingsSafe() {
  try {
    const raw = fs.readFileSync(getDefaultSettingsPath(), "utf8");
    const parsed = JSON.parse(raw);
    return {
      geminiApiKey: typeof parsed?.geminiApiKey === "string" ? parsed.geminiApiKey.trim() : "",
      geminiModel: typeof parsed?.geminiModel === "string" && parsed.geminiModel.trim()
        ? parsed.geminiModel.trim()
        : "gemini-3.5-flash-lite",
    };
  } catch {
    return { geminiApiKey: "", geminiModel: "gemini-3.5-flash-lite" };
  }
}

async function runBenchmarkSuite(flags) {
  const dirPath = path.resolve(String(flags.dir || "benchmark"));
  const audioMap = collectBaseFileMap(dirPath, AUDIO_EXTS);
  let refMap = collectBaseFileMap(dirPath, LYRICS_EXTS);
  const lrcsSubDir = path.join(dirPath, "LRCs");
  if (refMap.size === 0 && fs.existsSync(lrcsSubDir) && fs.statSync(lrcsSubDir).isDirectory()) {
    refMap = collectBaseFileMap(lrcsSubDir, LYRICS_EXTS);
  }

  const { startTranscription } = require("../src/main/services/transcription-worker");
  const { alignAndInterpolateLyrics } = require("../src/main/helpers/lyrics-aligner");

  const model = String(flags.model || "base");
  const device = String(flags.device || "auto");
  const useAlign = Boolean(flags.align);
  const useForcedAlign = Boolean(flags["forced-align"]);
  const dumpPredDir = typeof flags["dump-pred"] === "string" && flags["dump-pred"].trim()
    ? path.resolve(flags["dump-pred"].trim())
    : null;
  const rawTraceDir = flags["debug-trace"] || flags.debug_trace;
  const debugTraceDir = typeof rawTraceDir === "string" && rawTraceDir.trim()
    ? path.resolve(rawTraceDir.trim())
    : null;
  if (dumpPredDir) fs.mkdirSync(dumpPredDir, { recursive: true });
  if (debugTraceDir) fs.mkdirSync(debugTraceDir, { recursive: true });
  const vocalModelPath = typeof flags["vocal-model"] === "string" ? flags["vocal-model"] : null;
  const vocalIsolation = Boolean(vocalModelPath || flags.vocal);
  const rawLineGap = flags["line-gap"] !== undefined ? Number(flags["line-gap"]) : NaN;
  const lineGap = Number.isFinite(rawLineGap) && rawLineGap > 0 ? rawLineGap : null;
  const rawBeamSize = flags["beam-size"] !== undefined ? Number(flags["beam-size"]) : NaN;
  const beamSize = Number.isInteger(rawBeamSize) && rawBeamSize > 0 ? rawBeamSize : (useAlign ? 2 : 3);

  let apiKey = "";
  let geminiModel = "gemini-3.5-flash-lite";
  if (useAlign) {
    const appSettings = loadAppSettingsSafe();
    apiKey = typeof flags["api-key"] === "string" && flags["api-key"].trim()
      ? flags["api-key"].trim()
      : (process.env.GEMINI_API_KEY || appSettings.geminiApiKey || "");
    geminiModel = typeof flags["gemini-model"] === "string" && flags["gemini-model"].trim()
      ? flags["gemini-model"].trim()
      : (appSettings.geminiModel || "gemini-3.5-flash-lite");

    if (!apiKey) {
      throw new Error("--align requires --api-key, GEMINI_API_KEY, or geminiApiKey in settings.json.");
    }
  }

  const trackResults = [];
  const entries = [...audioMap.entries()]
    .filter(([base]) => refMap.has(base))
    .sort((a, b) => a[0].localeCompare(b[0]));

  for (let i = 0; i < entries.length; i += 1) {
    const [base, audioFile] = entries[i];
    const refFile = refMap.get(base);
    console.error(
      `[eval-sync] [${i + 1}/${entries.length}] ${useForcedAlign ? "Forced aligning" : "Transcribing"} ${base} (model=${model}, device=${device})...`
    );

    const refDoc = loadLyricsDocument(refFile);
    let officialLines = refDoc.lyrics.map((l) => l.text);
    let plainLyricsSource = "benchmark_ref";
    let trackDuration = null;
    let initialPrompt = null;

    const probed = await probeAudioEmbeddedAndDuration(audioFile);
    trackDuration = probed.duration;
    if (useAlign || useForcedAlign) {
      if (probed.embeddedLines && probed.embeddedLines.length > 0) {
        officialLines = probed.embeddedLines;
        plainLyricsSource = probed.plainLyricsSource || "embedded_plain";
      }
      if (useAlign) {
        initialPrompt = buildOpeningPromptHint(officialLines);
      }
    }

    const debugTracePath = debugTraceDir ? path.join(debugTraceDir, `${base}.trace.json`) : null;
    const tStart = Date.now();
    const workerOpts = {
      model,
      whisperDevice: device,
      language: typeof flags.language === "string" ? flags.language : null,
      vocalIsolation,
      vocalModelPath,
      initialPrompt,
      beamSize,
      ...(lineGap !== null ? { lineGap } : {}),
      ...(useForcedAlign ? { alignLyricsLines: officialLines } : {}),
      ...(debugTracePath ? { debugTracePath } : {}),
      collectMetrics: true,
    };

    let peakRssMb = null;
    let peakVramMb = null;
    const job = startTranscription(
      { path: audioFile, fileName: path.basename(audioFile) },
      workerOpts,
      (msg) => {
        if (msg?.type === "done") {
          if (Number.isFinite(msg.peakRssMb)) peakRssMb = msg.peakRssMb;
          if (Number.isFinite(msg.peakVramMb)) peakVramMb = msg.peakVramMb;
        }
      }
    );
    const whisperLines = await job.promise;

    let predictedLines = whisperLines;
    let alignMetrics = null;

    if (useAlign) {
      console.error(
        `[eval-sync] [${i + 1}/${entries.length}] Aligning ${base} with ${geminiModel} (source=${plainLyricsSource}, lines=${officialLines.length}, duration=${trackDuration ? `${trackDuration.toFixed(1)}s` : "unknown"})...`
      );
      const aligned = await alignAndInterpolateLyrics({
        track: { path: audioFile, title: base, duration: trackDuration },
        whisperLyrics: whisperLines,
        embeddedLyricsLines: officialLines,
        plainLyricsSource,
        settings: { geminiApiKey: apiKey, geminiModel },
      });
      if (aligned?.source && aligned.source !== "gemini") {
        console.error(
          `[eval-sync] [${i + 1}/${entries.length}] WARNING: Alignment fallback to ${aligned.source} (${aligned.errorCode || "unknown"}: ${aligned.errorMessage || ""})`
        );
      }
      if (aligned?.ok && Array.isArray(aligned.lyrics)) {
        predictedLines = aligned.lyrics;
        alignMetrics = aligned.metrics || null;
      }
    }

    const latencyMs = Date.now() - tStart;
    const trackEval = evaluateTrackSync(refDoc.lyrics, predictedLines, {
      trackName: base,
      hasExplicitEnd: refDoc.hasExplicitEnd,
      metrics: alignMetrics,
      latencyMs,
      trackDuration,
      peakRssMb,
      peakVramMb,
      includeAllLines: Boolean(dumpPredDir),
    });
    if (dumpPredDir) {
      const { lineComparison, ...summaryMetrics } = trackEval;
      fs.writeFileSync(
        path.join(dumpPredDir, `${base}.pred.json`),
        JSON.stringify(
          {
            trackName: base,
            meta: {
              model,
              device,
              vocalIsolation,
              forcedAlign: useForcedAlign,
              useAlign,
              trackDuration,
              peakRssMb,
              peakVramMb,
            },
            metrics: summaryMetrics,
            predictedLines,
            lineComparison: lineComparison || [],
          },
          null,
          2
        ),
        "utf8"
      );
      delete trackEval.lineComparison;
    }
    console.error(
      `[eval-sync] [${i + 1}/${entries.length}] Done ${base}: Start MAE=${fmtNum(trackEval.startMae, "s")}, ±0.5s=${fmtNum(trackEval.within05, "%", 1)}, pairs=${trackEval.pairCount}/${trackEval.referenceCount}, time=${latencyMs}ms`
    );
    trackResults.push(trackEval);
  }

  return buildReportObject(trackResults, {
    dir: dirPath,
    model,
    device,
    vocalIsolation,
    forcedAlign: useForcedAlign,
    lineGap,
    beamSize,
    useAlign,
    geminiModel: useAlign ? geminiModel : null,
  });
}

function writeJsonReport(outFlag, report) {
  if (!outFlag) return;
  const resolvedOut = path.resolve(String(outFlag));
  fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
  fs.writeFileSync(resolvedOut, JSON.stringify(report, null, 2), "utf8");
}

async function runCli() {
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  const flags = parseCliFlags(argv.slice(1));

  if (cmd === "eval") {
    if (!flags.ref || !flags.pred) {
      console.error("Usage: node scripts/eval-sync.js eval --ref <file|dir> --pred <file|dir> [--out <report.json>]");
      process.exit(1);
    }
    const report = evaluatePathPair(path.resolve(String(flags.ref)), path.resolve(String(flags.pred)));
    console.log(formatEvaluationMarkdown(report).trim());
    writeJsonReport(flags.out, report);
    return;
  }

  if (cmd === "compare") {
    if (!flags.base || !flags.curr) {
      console.error("Usage: node scripts/eval-sync.js compare --base <baseline.json> --curr <candidate.json>");
      process.exit(1);
    }
    const baseReport = JSON.parse(fs.readFileSync(path.resolve(String(flags.base)), "utf8"));
    const currReport = JSON.parse(fs.readFileSync(path.resolve(String(flags.curr)), "utf8"));
    console.log(formatComparisonMarkdown(compareReports(baseReport, currReport)).trim());
    return;
  }

  if (cmd === "run") {
    const report = await runBenchmarkSuite(flags);
    console.log(formatEvaluationMarkdown(report).trim());
    writeJsonReport(flags.out, report);
    return;
  }

  console.error("Usage: node scripts/eval-sync.js <eval|compare|run> [options]");
  process.exit(1);
}

if (require.main === module) {
  runCli().catch((err) => {
    console.error(`[eval-sync] Error: ${err.message}`);
    process.exit(1);
  });
}

module.exports = {
  parseVtt,
  loadLyricsDocument,
  alignEvaluationPairs,
  computeCer,
  countNonVocalHallucinations,
  evaluateTrackSync,
  aggregateEvaluation,
  compareReports,
  formatEvaluationMarkdown,
  formatComparisonMarkdown,
  evaluatePathPair,
};
