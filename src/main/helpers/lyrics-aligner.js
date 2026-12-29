const { alignLyricsWithGemini } = require("../services/gemini-service");
const { scrapeLyrics } = require("../services/lyrics-scraper");
const { normalizePlainLyricsLines } = require("../../shared/lyrics-core");

function distributeLinesByLength(items, rangeStart, rangeEnd, onAssign) {
  const totalGap = Math.max(0, rangeEnd - rangeStart);
  const lengths = items.map((item) => {
    const text = typeof item === "string" ? item : item?.text;
    return String(text || "").trim().length || 1;
  });
  const totalLength = lengths.reduce((sum, len) => sum + len, 0);

  let currentStart = rangeStart;
  for (let i = 0; i < items.length; i++) {
    const share = (lengths[i] / totalLength) * totalGap;
    const end = currentStart + share;
    onAssign(items[i], i, Number(currentStart.toFixed(3)), Number(end.toFixed(3)));
    currentStart = end;
  }
}

function classifyAlignError(failureStage, err) {
  const msg = String(err?.message || "");
  if (failureStage === "scrape") {
    if (/timed out/i.test(msg)) return "scrape_timeout";
    if (/empty_official_lyrics/i.test(msg)) return "empty_official_lyrics";
    return "scrape_not_found";
  }
  if (failureStage === "gemini") {
    if (/503|UNAVAILABLE|high demand|overloaded/i.test(msg)) return "gemini_overloaded";
    if (/429|RESOURCE_EXHAUSTED|quota|rate limit/i.test(msg)) return "gemini_rate_limited";
    if (/timed out/i.test(msg)) return "gemini_timeout";
    return "gemini_api_error";
  }
  if (failureStage === "matching") {
    if (/no_valid_alignment_matches/i.test(msg)) return "no_valid_matches";
    return "matching_error";
  }
  return "unknown";
}

function normalizeLineForRepeat(text) {
  return String(text || "").toLowerCase().replace(/[\s.,!?'"()\[\]「」『』、。・\-~～]/g, "");
}

/**
 * 앞 절의 반복 후렴 블록이 뒤 절의 시간대를 먼저 선점해 시간 역행을 유발하고
 * 뒤쪽에 동일한 미매칭 공식 가사 슬롯이 비어 있는 경우, 해당 블록을 제자리(뒤 절)로 이관합니다.
 */
function rehomeEarlyRepeatedBlocks(alignment, whisperMap, officialLines) {
  if (!Array.isArray(alignment) || alignment.length === 0 || !Array.isArray(officialLines) || officialLines.length === 0) {
    return { rehomedCount: 0 };
  }

  const sorted = [...alignment].sort((a, b) => a.official_index - b.official_index);
  const byIndex = new Map(sorted.map((item) => [item.official_index, item]));
  const getStart = (idx) => {
    const wId = byIndex.get(idx)?.whisper_id;
    const start = wId ? whisperMap.get(wId)?.start : null;
    return Number.isFinite(start) ? start : null;
  };

  let minWhisperStart = Infinity;
  let maxWhisperStart = -Infinity;
  whisperMap.forEach((w) => {
    if (Number.isFinite(w?.start)) {
      if (w.start < minWhisperStart) minWhisperStart = w.start;
      if (w.start > maxWhisperStart) maxWhisperStart = w.start;
    }
  });
  const vocalSpan = Number.isFinite(minWhisperStart) && maxWhisperStart > minWhisperStart
    ? maxWhisperStart - minWhisperStart
    : 1;

  const mappedIndices = sorted
    .map((item) => item.official_index)
    .filter((idx) => getStart(idx) !== null);
  if (mappedIndices.length <= 1) {
    return { rehomedCount: 0 };
  }

  const inversionIndices = [];
  let suffixMinStart = Infinity;
  for (let k = mappedIndices.length - 1; k >= 0; k--) {
    const idx = mappedIndices[k];
    const start = getStart(idx);
    if (start > suffixMinStart + 1e-6) {
      inversionIndices.push(idx);
    }
    if (start < suffixMinStart) {
      suffixMinStart = start;
    }
  }
  if (inversionIndices.length === 0) {
    return { rehomedCount: 0 };
  }
  inversionIndices.reverse();

  const runs = [[inversionIndices[0]]];
  for (let k = 1; k < inversionIndices.length; k++) {
    const prevIdx = inversionIndices[k - 1];
    const currIdx = inversionIndices[k];
    const lastRun = runs[runs.length - 1];
    if (currIdx - prevIdx <= 2 && getStart(currIdx) >= getStart(prevIdx)) {
      lastRun.push(currIdx);
    } else {
      runs.push([currIdx]);
    }
  }

  let rehomedCount = 0;
  const totalLinesDenom = Math.max(1, officialLines.length - 1);

  for (const run of runs) {
    const runFirst = run[0];
    const runLast = run[run.length - 1];
    const runFirstStart = getStart(runFirst);
    const runLastStart = getStart(runLast);
    if (runFirstStart === null || runLastStart === null) continue;

    let bIdx = null;
    for (const item of sorted) {
      if (item.official_index <= runLast) continue;
      const s = getStart(item.official_index);
      if (s !== null && s < runFirstStart) {
        bIdx = item.official_index;
        break;
      }
    }
    if (bIdx === null) continue;

    const runSet = new Set(run);
    let bestDelta = null;
    let bestScore = Infinity;

    const minDelta = bIdx - runFirst + 1;
    const maxDelta = officialLines.length - 1 - runLast;
    for (let delta = minDelta; delta <= maxDelta; delta++) {
      let validTarget = true;
      for (const idx of run) {
        const srcNorm = normalizeLineForRepeat(officialLines[idx]);
        const dstNorm = normalizeLineForRepeat(officialLines[idx + delta]);
        if (!srcNorm || srcNorm !== dstNorm) {
          validTarget = false;
          break;
        }
        const srcItem = byIndex.get(idx);
        const dstItem = byIndex.get(idx + delta);
        if (!dstItem || (dstItem.whisper_id !== null && dstItem.whisper_id !== srcItem?.whisper_id)) {
          validTarget = false;
          break;
        }
      }
      if (!validTarget) continue;

      const targetStart = runFirst + delta;
      const targetEnd = runLast + delta;
      let beforeStart = -Infinity;
      let afterStart = Infinity;
      for (const item of sorted) {
        const idx = item.official_index;
        if (runSet.has(idx)) continue;
        const s = getStart(idx);
        if (s === null) continue;
        if (idx < targetStart) {
          if (s > beforeStart) beforeStart = s;
        } else if (idx > targetEnd) {
          if (s < afterStart) {
            afterStart = s;
          }
        }
      }

      if (beforeStart > runFirstStart + 1e-6 || afterStart < runLastStart - 1e-6) {
        continue;
      }

      const avgIdx = run.reduce((sum, idx) => sum + idx, 0) / run.length;
      const avgStart = run.reduce((sum, idx) => sum + getStart(idx), 0) / run.length;
      const lineRelPos = (avgIdx + delta) / totalLinesDenom;
      const timeRelPos = Number.isFinite(minWhisperStart) ? (avgStart - minWhisperStart) / vocalSpan : lineRelPos;
      const posDiff = Math.abs(lineRelPos - timeRelPos);
      if (posDiff < bestScore) {
        bestScore = posDiff;
        bestDelta = delta;
      }
    }

    if (bestDelta !== null) {
      const savedIds = run.map((idx) => byIndex.get(idx).whisper_id);
      for (const idx of run) {
        byIndex.get(idx).whisper_id = null;
      }
      run.forEach((idx, t) => {
        byIndex.get(idx + bestDelta).whisper_id = savedIds[t];
      });
      rehomedCount += run.length;
      console.log(
        `[Aligner] Rehomed early repeated chorus block [${runFirst}..${runLast}] -> [${runFirst + bestDelta}..${runLast + bestDelta}].`
      );
    }
  }

  return { rehomedCount };
}

/**
 * 시간 역행(Chronological inversion) 및 미래 후렴 점프 이상치, 유효하지 않은 whisper_id 매핑을
 * 최장 단조 비감소 부분 수열(LIS) 기반으로 선별 무효화합니다.
 */
function invalidateTimeReversals(alignment, whisperMap, officialCount = null) {
  if (!Array.isArray(alignment) || alignment.length === 0) {
    return { invalidatedCount: 0 };
  }

  const sortedAlignment = [...alignment].sort((a, b) => a.official_index - b.official_index);
  const validItems = [];
  let invalidatedCount = 0;

  for (const item of sortedAlignment) {
    if (!item?.whisper_id) continue;
    const wLine = whisperMap.get(item.whisper_id);
    if (!wLine || !Number.isFinite(wLine.start)) {
      item.whisper_id = null;
      invalidatedCount += 1;
      continue;
    }
    validItems.push({
      item,
      start: wLine.start,
      idx: item.official_index,
      wId: item.whisper_id
    });
  }

  const n = validItems.length;
  if (n <= 1) {
    return { invalidatedCount };
  }

  const whisperStarts = [];
  whisperMap.forEach((w) => {
    if (Number.isFinite(w?.start)) {
      whisperStarts.push(w.start);
    }
  });
  whisperStarts.sort((a, b) => a - b);
  const minW = whisperStarts.length > 0 ? whisperStarts[0] : 0;
  const maxW = whisperStarts.length > 0 ? whisperStarts[whisperStarts.length - 1] : 0;
  const vocalSpan = maxW - minW;

  const nodeReward = validItems.map((curr) => {
    if (Number.isFinite(officialCount) && officialCount >= 6 && vocalSpan >= 20) {
      const timePos = (curr.start - minW) / vocalSpan;
      const remainingLines = Math.max(0, officialCount - 1 - curr.idx);
      let remainingWhisperCount = 0;
      for (const ws of whisperStarts) {
        if (ws > curr.start + 0.1) remainingWhisperCount += 1;
      }
      if (timePos >= 0.88 && remainingLines >= 4 && remainingWhisperCount < remainingLines * 0.5) {
        return 0.4;
      }
    }
    return 1.0;
  });

  // 최장 유효 시퀀스를 찾되, 고유 whisper_id 매칭(+nodeReward)이 인접 중복 공유(+0.01)보다 우선되도록 점수를 부여하고
  // 점수가 같으면 인접 시간 점프 제곱합이 작은(급격한 점프가 적은) 시퀀스를 우선합니다.
  const dpScore = nodeReward.slice();
  const dpJumpSq = new Array(n).fill(0);
  const dpParent = new Array(n).fill(-1);
  const SCORE_EPS = 1e-6;

  for (let i = 0; i < n; i++) {
    const curr = validItems[i];
    for (let j = 0; j < i; j++) {
      const prev = validItems[j];
      const canFollow = prev.wId === curr.wId
        ? curr.idx === prev.idx + 1
        : curr.start >= prev.start;

      if (!canFollow) continue;

      const stepScore = prev.wId === curr.wId ? 0.01 : nodeReward[i];
      const candScore = dpScore[j] + stepScore;
      const gap = Math.max(0, curr.start - prev.start);
      const candJumpSq = dpJumpSq[j] + gap * gap;

      const isBetterScore = candScore > dpScore[i] + SCORE_EPS;
      const isTiedScore = Math.abs(candScore - dpScore[i]) <= SCORE_EPS;
      if (isBetterScore || (isTiedScore && candJumpSq < dpJumpSq[i])) {
        dpScore[i] = candScore;
        dpJumpSq[i] = candJumpSq;
        dpParent[i] = j;
      }
    }
  }

  let bestEnd = 0;
  for (let i = 1; i < n; i++) {
    const isBetterScore = dpScore[i] > dpScore[bestEnd] + SCORE_EPS;
    const isTiedScore = Math.abs(dpScore[i] - dpScore[bestEnd]) <= SCORE_EPS;
    if (isBetterScore || (isTiedScore && dpJumpSq[i] < dpJumpSq[bestEnd])) {
      bestEnd = i;
    }
  }

  const keptPositions = new Set();
  for (let cur = bestEnd; cur !== -1; cur = dpParent[cur]) {
    keptPositions.add(cur);
  }

  let prevKeptStart = null;
  for (let i = 0; i < n; i++) {
    if (keptPositions.has(i)) {
      prevKeptStart = validItems[i].start;
    } else {
      const outlier = validItems[i];
      console.warn(
        `[Aligner] Invalidated out-of-order/outlier match at official_index ${outlier.idx} ` +
        `(whisper_id: ${outlier.wId}, start: ${outlier.start}s, prev_kept: ${prevKeptStart ?? "none"}s).`
      );
      outlier.item.whisper_id = null;
      invalidatedCount += 1;
    }
  }

  return { invalidatedCount };
}

/**
 * 동일 whisper_id에 매핑된 연속 공식 가사 줄을 words 단어 경계·침묵 간격을 활용해 분할합니다.
 * 단어 타임스탬프가 부족하면 null을 반환해 글자 수 비례 분할로 폴백합니다.
 */
function splitClusterByWords(officialSubLines, whisperLine) {
  if (!Array.isArray(officialSubLines) || officialSubLines.length < 2) {
    return null;
  }
  const rawWords = Array.isArray(whisperLine?.words)
    ? whisperLine.words.filter((w) => Number.isFinite(w?.start) && Number.isFinite(w?.end))
    : [];
  const k = officialSubLines.length;
  const W = rawWords.length;
  if (W < k) {
    return null;
  }

  const lineLens = officialSubLines.map((line) => String(line || "").replace(/\s+/g, "").length || 1);
  const totalLineLen = lineLens.reduce((sum, len) => sum + len, 0);
  const targetRatios = [0];
  let cumLineLen = 0;
  for (let i = 0; i < k; i++) {
    cumLineLen += lineLens[i];
    targetRatios.push(cumLineLen / totalLineLen);
  }

  const wordLens = rawWords.map((w) => String(w.text ?? w.word ?? "").replace(/\s+/g, "").length || 1);
  const totalWordLen = wordLens.reduce((sum, len) => sum + len, 0);
  const wordCumRatios = new Array(W + 1).fill(0);
  let cumWordLen = 0;
  for (let idx = 0; idx < W; idx++) {
    cumWordLen += wordLens[idx];
    wordCumRatios[idx + 1] = cumWordLen / totalWordLen;
  }

  const gaps = new Array(W + 1).fill(0);
  for (let idx = 1; idx < W; idx++) {
    gaps[idx] = Math.max(0, rawWords[idx].start - rawWords[idx - 1].end);
  }

  const cutsCount = k - 1;
  const dp = Array.from({ length: cutsCount + 1 }, () => new Array(W).fill(Infinity));
  const parent = Array.from({ length: cutsCount + 1 }, () => new Array(W).fill(-1));
  dp[0][0] = 0;

  for (let s = 1; s <= cutsCount; s++) {
    const minIdx = s;
    const maxIdx = W - (k - s);
    for (let idx = minIdx; idx <= maxIdx; idx++) {
      const stepCost = Math.abs(wordCumRatios[idx] - targetRatios[s]) - Math.min(gaps[idx], 1.0) * 0.45;
      const prevMin = s === 1 ? 0 : s - 1;
      for (let prevIdx = prevMin; prevIdx < idx; prevIdx++) {
        if (!Number.isFinite(dp[s - 1][prevIdx])) continue;
        const cand = dp[s - 1][prevIdx] + stepCost;
        if (cand < dp[s][idx]) {
          dp[s][idx] = cand;
          parent[s][idx] = prevIdx;
        }
      }
    }
  }

  let bestEndIdx = -1;
  let bestCost = Infinity;
  for (let idx = cutsCount; idx <= W - 1; idx++) {
    if (dp[cutsCount][idx] < bestCost) {
      bestCost = dp[cutsCount][idx];
      bestEndIdx = idx;
    }
  }
  if (bestEndIdx === -1) {
    return null;
  }

  const cuts = new Array(cutsCount);
  let cur = bestEndIdx;
  for (let s = cutsCount; s >= 1; s--) {
    cuts[s - 1] = cur;
    cur = parent[s][cur];
  }
  const splitIndices = [0, ...cuts, W];

  const windows = [];
  for (let i = 0; i < k; i++) {
    const firstWord = rawWords[splitIndices[i]];
    const lastWord = rawWords[splitIndices[i + 1] - 1];
    const start = Number(firstWord.start.toFixed(3));
    const end = Number(Math.max(lastWord.end, firstWord.start + 0.1).toFixed(3));
    windows.push({ start, end });
  }
  return windows;
}

/**
 * 동일 whisper_id가 연속된 공식 가사 줄에 매핑된 경우 words 단어 경계(우선) 또는 글자 수 비율로 분할하고 비연속 중복은 가장 위치가 부합하는 클러스터만 사용합니다.
 */
function buildOfficialTimeMap(alignment, whisperMap, officialLines, stats = null) {
  const whisperToOfficialMap = new Map();
  for (const item of alignment || []) {
    if (!item?.whisper_id) continue;
    if (!whisperToOfficialMap.has(item.whisper_id)) {
      whisperToOfficialMap.set(item.whisper_id, []);
    }
    whisperToOfficialMap.get(item.whisper_id).push(item.official_index);
  }

  let maxWhisperStart = 0;
  whisperMap.forEach((w) => {
    if (Number.isFinite(w?.start) && w.start > maxWhisperStart) {
      maxWhisperStart = w.start;
    }
  });
  const totalLinesDenom = Math.max(1, (officialLines?.length || 1) - 1);

  const officialTimeMap = new Map();
  whisperToOfficialMap.forEach((indices, wId) => {
    const whisperLine = whisperMap.get(wId);
    if (!whisperLine) return;

    if (indices.length === 1) {
      officialTimeMap.set(indices[0], { start: whisperLine.start, end: whisperLine.end });
      if (stats?.usedWhisperIds) stats.usedWhisperIds.add(wId);
      return;
    }

    indices.sort((a, b) => a - b);
    const clusters = [[indices[0]]];
    for (let k = 1; k < indices.length; k++) {
      const lastCluster = clusters[clusters.length - 1];
      if (indices[k] === lastCluster[lastCluster.length - 1] + 1) {
        lastCluster.push(indices[k]);
      } else {
        clusters.push([indices[k]]);
      }
    }

    let chosenCluster = clusters[0];
    if (clusters.length > 1) {
      const whisperRelPos = maxWhisperStart > 0 ? whisperLine.start / maxWhisperStart : 0;
      let bestScore = Infinity;
      for (const cluster of clusters) {
        const avgIdx = cluster.reduce((sum, idx) => sum + idx, 0) / cluster.length;
        const lineRelPos = avgIdx / totalLinesDenom;
        const posDiff = Math.abs(lineRelPos - whisperRelPos);
        if (posDiff < bestScore - 0.05) {
          bestScore = posDiff;
          chosenCluster = cluster;
        }
      }
      for (const cluster of clusters) {
        if (cluster === chosenCluster) continue;
        for (const ignoredIdx of cluster) {
          if (stats) stats.nonContiguousIgnoredCount += 1;
          console.warn(`[Aligner] Ignored non-contiguous duplicate whisper_id ${wId} at official_index ${ignoredIdx}.`);
        }
      }
    }

    if (chosenCluster.length === 1) {
      officialTimeMap.set(chosenCluster[0], { start: whisperLine.start, end: whisperLine.end });
      if (stats?.usedWhisperIds) stats.usedWhisperIds.add(wId);
    } else {
      const subLines = chosenCluster.map((idx) => officialLines[idx]);
      const wordSplitWindows = splitClusterByWords(subLines, whisperLine);
      if (wordSplitWindows) {
        wordSplitWindows.forEach((win, i) => {
          officialTimeMap.set(chosenCluster[i], win);
        });
        console.log(`[Aligner] Split duplicate whisper_id ${wId} across ${chosenCluster.length} official lines using word boundaries.`);
      } else {
        distributeLinesByLength(
          subLines,
          whisperLine.start,
          whisperLine.end,
          (_text, i, start, end) => {
            officialTimeMap.set(chosenCluster[i], { start, end });
          }
        );
        console.log(`[Aligner] Split duplicate whisper_id ${wId} across ${chosenCluster.length} official lines based on text length.`);
      }
      if (stats) stats.duplicateSplitCount += 1;
      if (stats?.usedWhisperIds) stats.usedWhisperIds.add(wId);
    }
  });

  return officialTimeMap;
}

function computeTypicalLineDuration(finalLyrics) {
  const durs = [];
  for (const item of finalLyrics || []) {
    if (Number.isFinite(item?.start) && Number.isFinite(item?.end)) {
      const d = item.end - item.start;
      if (d > 0.3) durs.push(d);
    }
  }
  if (durs.length === 0) return 2.5;
  durs.sort((a, b) => a - b);
  const median = durs[Math.floor(durs.length / 2)];
  return Math.max(2.0, Math.min(6.0, median));
}

function collectUnusedWhisperSegments(whisperLyrics, finalLyrics, usedWhisperIds) {
  const anchoredRanges = [];
  for (const item of finalLyrics || []) {
    if (Number.isFinite(item?.start) && Number.isFinite(item?.end)) {
      anchoredRanges.push([item.start, item.end]);
    }
  }

  return (whisperLyrics || [])
    .filter((w) => {
      if (!w || !Number.isFinite(w.start) || !Number.isFinite(w.end) || w.end <= w.start) {
        return false;
      }
      if (usedWhisperIds && usedWhisperIds.size > 0) {
        return !usedWhisperIds.has(w.id);
      }
      return !anchoredRanges.some(([aStart, aEnd]) => w.start < aEnd - 0.2 && w.end > aStart + 0.2);
    })
    .sort((a, b) => a.start - b.start);
}

function findUnusedInWindow(unusedSegments, winStart, winEnd) {
  return unusedSegments.filter((w) => {
    const dur = w.end - w.start;
    if (dur < 0.6) return false;
    const afterStart = winStart === 0 ? w.start >= 0 : w.start >= winStart - 0.15;
    return afterStart && w.start < winEnd - 0.15 && w.end <= winEnd + 0.5;
  });
}

function assignMissingBlock(items, winStart, winEnd, unusedInWin, typicalLineDur, { isLeading = false, isTrailing = false } = {}) {
  if (!Array.isArray(items) || items.length === 0) return;

  if (unusedInWin.length === items.length) {
    let cursor = winStart;
    for (let j = 0; j < items.length; j++) {
      const seg = unusedInWin[j];
      const start = Number(Math.max(cursor, seg.start).toFixed(3));
      const nextCap = j + 1 < items.length
        ? Math.min(winEnd, Math.max(start + 0.4, unusedInWin[j + 1].start))
        : winEnd;
      const end = Number(Math.min(nextCap, Math.max(seg.end, start + 0.4)).toFixed(3));
      items[j].start = start;
      items[j].end = end;
      cursor = end;
    }
    return;
  }

  if (unusedInWin.length > 0) {
    const envStart = Math.max(winStart, unusedInWin[0].start);
    const envEnd = Math.min(winEnd, unusedInWin[unusedInWin.length - 1].end);
    const minPlausibleSpan = Math.max(1.2, items.length * Math.max(1.5, typicalLineDur * 0.45));
    if (envEnd - envStart >= minPlausibleSpan) {
      distributeLinesByLength(items, envStart, envEnd, (item, _k, start, end) => {
        item.start = start;
        item.end = end;
      });
      return;
    }
  }

  const totalGap = Math.max(0, winEnd - winStart);
  const longInterludeThreshold = Math.max(12.0, items.length * typicalLineDur * 2.2);

  if (isLeading) {
    const estBlockSec = Math.min(winEnd, Math.max(items.length * Math.min(typicalLineDur, 2.8), 1.2));
    const blockStart = Math.max(0, winEnd - estBlockSec);
    distributeLinesByLength(items, blockStart, winEnd, (item, _k, start, end) => {
      item.start = start;
      item.end = end;
    });
    return;
  }

  if (!isTrailing && totalGap > longInterludeThreshold) {
    const estBlockSec = Math.min(totalGap, items.length * typicalLineDur);
    const blockStart = Math.max(winStart, winEnd - estBlockSec);
    distributeLinesByLength(items, blockStart, winEnd, (item, _k, start, end) => {
      item.start = start;
      item.end = end;
    });
    return;
  }

  if (isTrailing && totalGap > longInterludeThreshold) {
    const blockEnd = Math.min(winEnd, winStart + items.length * typicalLineDur);
    distributeLinesByLength(items, winStart, blockEnd, (item, _k, start, end) => {
      item.start = start;
      item.end = end;
    });
    return;
  }

  distributeLinesByLength(items, winStart, winEnd, (item, _k, start, end) => {
    item.start = start;
    item.end = end;
  });
}

/**
 * 매칭이 누락된 선두 및 중간/말미 가사 줄을 미사용 Whisper 세그먼트(보컬 활성 구간)와 전형적 줄 길이를 반영해 보간합니다.
 */
function interpolateMissingLines(finalLyrics, whisperLyrics, maxDuration, usedWhisperIds = null) {
  if (!Array.isArray(finalLyrics) || finalLyrics.length === 0) {
    return { interpolatedCount: 0 };
  }

  const typicalLineDur = computeTypicalLineDuration(finalLyrics);
  const unusedSegments = collectUnusedWhisperSegments(whisperLyrics, finalLyrics, usedWhisperIds);
  let interpolatedCount = 0;

  if (finalLyrics[0].start === null) {
    const firstMatchedIdx = finalLyrics.findIndex((item) => item.start !== null);
    if (firstMatchedIdx > 0) {
      const firstMatchedStart = Math.max(0, finalLyrics[firstMatchedIdx].start);
      const leadingItems = finalLyrics.slice(0, firstMatchedIdx);
      const unusedInWin = findUnusedInWindow(unusedSegments, 0, firstMatchedStart);
      assignMissingBlock(leadingItems, 0, firstMatchedStart, unusedInWin, typicalLineDur, { isLeading: true });
      interpolatedCount += firstMatchedIdx;
    } else {
      finalLyrics[0].start = 0.0;
      finalLyrics[0].end = whisperLyrics[0] ? Math.max(Math.min(whisperLyrics[0].start, 1.5), 0.8) : 1.0;
      interpolatedCount += 1;
    }
  }

  let i = 0;
  while (i < finalLyrics.length) {
    if (finalLyrics[i].start !== null) {
      i++;
      continue;
    }

    const startNullIdx = i;
    let endNullIdx = i;
    while (endNullIdx < finalLyrics.length && finalLyrics[endNullIdx].start === null) {
      endNullIdx++;
    }

    const isTrailing = endNullIdx >= finalLyrics.length;
    const prevEnd = startNullIdx - 1 >= 0 ? finalLyrics[startNullIdx - 1].end : 0.5;
    const nextStart = !isTrailing
      ? finalLyrics[endNullIdx].start
      : (maxDuration !== null ? maxDuration : (prevEnd + (endNullIdx - startNullIdx) * 2.0));

    const blockItems = finalLyrics.slice(startNullIdx, endNullIdx);
    const unusedInWin = findUnusedInWindow(unusedSegments, prevEnd, nextStart);
    assignMissingBlock(blockItems, prevEnd, nextStart, unusedInWin, typicalLineDur, {
      isLeading: false,
      isTrailing: isTrailing && maxDuration !== null,
    });
    interpolatedCount += (endNullIdx - startNullIdx);

    i = endNullIdx;
  }

  return { interpolatedCount };
}

/**
 * 최대 트랙 길이를 초과하지 않도록 제한하고, 최소 표시 시간(0.8초) 보정 및 순차 ID를 재할당합니다.
 */
function clampLyricDurations(finalLyrics, maxDuration) {
  for (const lyric of finalLyrics) {
    if (maxDuration !== null) {
      if (lyric.start > maxDuration) {
        lyric.start = Number(Math.max(0, maxDuration - 0.8).toFixed(3));
      }
      if (lyric.end > maxDuration) {
        lyric.end = maxDuration;
      }
      if (lyric.start >= lyric.end) {
        lyric.start = Number(Math.max(0, lyric.end - 0.8).toFixed(3));
      }
    }

    if (lyric.end <= lyric.start || lyric.end - lyric.start < 0.2) {
      lyric.end = Number((lyric.start + 0.8).toFixed(3));
      if (maxDuration !== null && lyric.end > maxDuration) {
        lyric.end = maxDuration;
        lyric.start = Number(Math.max(0, maxDuration - 0.8).toFixed(3));
      }
    }
  }

  finalLyrics.forEach((lyric, idx) => {
    lyric.id = `align_${String(idx + 1).padStart(3, "0")}`;
  });
}

async function alignAndInterpolateLyrics(payload, runtimeOptions = {}) {
  const { track, whisperLyrics, settings, customQuery, embeddedLyricsLines, plainLyricsSource } = payload || {};
  const signal = runtimeOptions?.signal || payload?.signal || null;
  const onProgress = runtimeOptions?.onProgress || payload?.onProgress || null;
  const alignFn = runtimeOptions?.deps?.alignLyricsWithGemini || alignLyricsWithGemini;
  const scrapeFn = runtimeOptions?.deps?.scrapeLyrics || scrapeLyrics;

  const emitProgress = (msg) => {
    if (!signal?.aborted && typeof onProgress === "function") {
      onProgress(msg);
    }
  };

  const apiKey = settings?.geminiApiKey;
  const maxDuration = (track?.duration && !isNaN(track.duration) && track.duration > 0) ? Number(track.duration) : null;

  if (typeof apiKey !== "string" || !apiKey.trim()) {
    return { ok: false, error: "missing_api_key" };
  }
  if (!whisperLyrics || whisperLyrics.length === 0) {
    return { ok: false, error: "no_whisper_lyrics" };
  }
  if (signal?.aborted) {
    return { ok: false, cancelled: true, error: "cancelled" };
  }

  let failureStage = "unknown";
  let officialLines = null;
  const startedAt = Date.now();

  try {
    let lyricsSource;

    if (embeddedLyricsLines && embeddedLyricsLines.length > 0) {
      failureStage = "scrape";
      lyricsSource = (!plainLyricsSource || plainLyricsSource === "embedded_plain") ? "embedded" : plainLyricsSource;
      officialLines = normalizePlainLyricsLines(embeddedLyricsLines);
      console.log(`[Aligner] Using ${lyricsSource} lyrics as official source (${officialLines.length} lines) — skipping scraping`);
      emitProgress({ type: "progress", stage: "align_gemini", percent: 0.45 });
    } else {
      failureStage = "scrape";
      lyricsSource = "lrclib";
      emitProgress({ type: "progress", stage: "align_scraping", percent: 0.25 });
      const officialText = await scrapeFn(track, whisperLyrics, customQuery, { signal });
      officialLines = normalizePlainLyricsLines(officialText);
    }

    if (signal?.aborted) {
      return { ok: false, cancelled: true, error: "cancelled" };
    }

    if (officialLines.length === 0) {
      throw new Error("empty_official_lyrics");
    }

    // 2. Gemini API 호출 (gemini-service 모듈 위임)
    failureStage = "gemini";
    emitProgress({ type: "progress", stage: "align_gemini", percent: 0.55 });
    const geminiModel = settings?.geminiModel || "gemini-3.5-flash-lite";
    const rawAlignment = await alignFn(apiKey, officialLines, whisperLyrics, geminiModel, maxDuration, {
      signal,
      onFallback: ({ fromModel, toModel }) => {
        console.warn(`[Aligner] Model ${fromModel} overloaded/unavailable, falling back to ${toModel}`);
        emitProgress({ type: "progress", stage: "align_gemini_fallback", percent: 0.65 });
      }
    });

    if (signal?.aborted) {
      return { ok: false, cancelled: true, error: "cancelled" };
    }

    failureStage = "matching";
    const whisperMap = new Map();
    whisperLyrics.forEach((item) => whisperMap.set(item.id, item));

    const alignmentByIndex = new Map();
    for (const item of (Array.isArray(rawAlignment) ? rawAlignment : [])) {
      const idx = item?.official_index;
      if (!Number.isInteger(idx) || idx < 0 || idx >= officialLines.length) {
        continue;
      }
      const existing = alignmentByIndex.get(idx);
      const isValidWhisper = typeof item?.whisper_id === "string" && whisperMap.has(item.whisper_id);
      if (!existing) {
        alignmentByIndex.set(idx, item);
      } else {
        const existingValid = typeof existing?.whisper_id === "string" && whisperMap.has(existing.whisper_id);
        if (!existingValid && isValidWhisper) {
          alignmentByIndex.set(idx, item);
        }
      }
    }
    const alignment = Array.from(alignmentByIndex.values());

    rehomeEarlyRepeatedBlocks(alignment, whisperMap, officialLines);
    const { invalidatedCount } = invalidateTimeReversals(alignment, whisperMap, officialLines.length);
    const alignMapStats = {
      duplicateSplitCount: 0,
      nonContiguousIgnoredCount: 0,
      usedWhisperIds: new Set()
    };
    const officialTimeMap = buildOfficialTimeMap(alignment, whisperMap, officialLines, alignMapStats);

    // 유효 매칭이 0건이면 엉뚱한 균등 보간 대신 Whisper 가사로 안전 폴백
    if (officialTimeMap.size === 0) {
      throw new Error("no_valid_alignment_matches");
    }

    // 4. 공식 가사에 배분된 싱크 입히기
    const finalLyrics = officialLines.map((text, index) => {
      const timeInfo = officialTimeMap.get(index);
      return {
        id: `align_${String(index + 1).padStart(3, "0")}`,
        start: timeInfo ? timeInfo.start : null,
        end: timeInfo ? timeInfo.end : null,
        text
      };
    });

    // 5. 누락 구간 보간 (미사용 Whisper 세그먼트 · 보컬 공백 반영) 및 듀레이션/트랙 길이 보정
    const { interpolatedCount } = interpolateMissingLines(
      finalLyrics,
      whisperLyrics,
      maxDuration,
      alignMapStats.usedWhisperIds
    );
    clampLyricDurations(finalLyrics, maxDuration);

    emitProgress({ type: "progress", stage: "saving", percent: 1.0 });

    const durationMs = Math.max(0, Date.now() - startedAt);
    const matchedCount = officialTimeMap.size;
    const totalCount = finalLyrics.length;
    const metrics = {
      matchedCount,
      totalCount,
      anchorMatchRate: totalCount > 0 ? Number((matchedCount / totalCount).toFixed(4)) : 0,
      invalidatedCount,
      duplicateSplitCount: alignMapStats.duplicateSplitCount,
      nonContiguousIgnoredCount: alignMapStats.nonContiguousIgnoredCount,
      interpolatedCount,
      durationMs
    };

    return {
      ok: true,
      lyrics: finalLyrics,
      source: "gemini",
      lyricsSource,
      officialLyricsLines: officialLines,
      matchedCount,
      totalCount,
      metrics
    };

  } catch (err) {
    if (err?.cancelled || err?.message === "cancelled" || signal?.aborted) {
      return { ok: false, cancelled: true, error: "cancelled" };
    }

    const redactSecret = (text) => {
      const str = String(text || "");
      const key = typeof apiKey === "string" ? apiKey.trim() : "";
      if (!key) return str;
      return str.split(key).join("***");
    };
    const safeMessage = redactSecret(err?.message || "unknown_error");
    const errorCode = classifyAlignError(failureStage, err);
    console.warn(`[Aligner] AI Alignment failed at stage=${failureStage} (${errorCode}), falling back to whisper lyrics: ${safeMessage}`);
    if (err?.stack) {
      console.warn(redactSecret(err.stack));
    }

    const fallbackLyrics = whisperLyrics.map((lyric, idx) => ({
      id: `line_${String(idx + 1).padStart(3, "0")}`,
      start: lyric.start,
      end: lyric.end,
      text: lyric.text
    }));
    return {
      ok: true,
      lyrics: fallbackLyrics,
      source: "whisper",
      warning: "fallback_to_whisper",
      officialLyricsLines: Array.isArray(officialLines) && officialLines.length > 0 ? officialLines : null,
      failureStage,
      errorCode,
      errorMessage: safeMessage,
      errorDetail: safeMessage
    };
  }
}

module.exports = {
  alignAndInterpolateLyrics,
  rehomeEarlyRepeatedBlocks,
  invalidateTimeReversals,
  buildOfficialTimeMap,
  interpolateMissingLines,
  clampLyricDurations
};
