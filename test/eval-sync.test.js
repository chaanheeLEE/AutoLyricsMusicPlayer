const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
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
} = require("../scripts/eval-sync");
const { alignAndInterpolateLyrics } = require("../src/main/helpers/lyrics-aligner");

test("parseVtt and loadLyricsDocument distinguish LRC vs explicit-end VTT/JSON sources", () => {
  const vttSample = [
    "WEBVTT",
    "",
    "1",
    "00:00:05.000 --> 00:00:08.500",
    "첫 번째 가사",
    "",
    "00:10.200 --> 00:14.000",
    "두 번째 가사",
  ].join("\n");

  const parsedVtt = parseVtt(vttSample);
  assert.equal(parsedVtt.length, 2);
  assert.equal(parsedVtt[0].start, 5);
  assert.equal(parsedVtt[0].end, 8.5);
  assert.equal(parsedVtt[1].start, 10.2);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "alp-eval-"));
  try {
    const lrcFile = path.join(tmpDir, "song.lrc");
    const vttFile = path.join(tmpDir, "song.vtt");
    const jsonFile = path.join(tmpDir, "song.json");

    fs.writeFileSync(lrcFile, "[00:05.00]첫 번째 가사\n[00:10.00]두 번째 가사\n", "utf8");
    fs.writeFileSync(vttFile, vttSample, "utf8");
    fs.writeFileSync(jsonFile, JSON.stringify({
      lyrics: [{ start: 5.1, end: 8.6, text: "첫 번째 가사" }],
      metrics: { anchorMatchRate: 1 },
    }), "utf8");

    const lrcDoc = loadLyricsDocument(lrcFile);
    assert.equal(lrcDoc.hasExplicitEnd, false);
    assert.equal(lrcDoc.lyrics.length, 2);

    const vttDoc = loadLyricsDocument(vttFile);
    assert.equal(vttDoc.hasExplicitEnd, true);

    const jsonDoc = loadLyricsDocument(jsonFile);
    assert.equal(jsonDoc.hasExplicitEnd, true);
    assert.equal(jsonDoc.metrics.anchorMatchRate, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("evaluateTrackSync computes exact start/end MAE, P90, bias, tolerance hits, and worst lines", () => {
  const ref = [
    { start: 10.0, end: 13.0, text: "라인 1" },
    { start: 20.0, end: 23.0, text: "라인 2" },
    { start: 30.0, end: 33.0, text: "라인 3" },
    { start: 40.0, end: 43.0, text: "라인 4" },
  ];
  // Errors: +0.2, +0.4, -0.8, +1.2 -> abs: 0.2, 0.4, 0.8, 1.2 -> MAE = 0.65, bias = +0.25
  const pred = [
    { start: 10.2, end: 13.4, text: "라인 1" },
    { start: 20.4, end: 23.4, text: "라인 2" },
    { start: 29.2, end: 32.2, text: "라인 3" },
    { start: 41.2, end: 44.2, text: "라인 4" },
  ];

  const lrcEval = evaluateTrackSync(ref, pred, { trackName: "test_track", hasExplicitEnd: false });
  assert.equal(lrcEval.pairCount, 4);
  assert.equal(lrcEval.lineCoverage, 1);
  assert.equal(lrcEval.startMae, 0.65);
  assert.equal(lrcEval.startMedian, 0.4);
  assert.equal(lrcEval.startP90, 1.2);
  assert.equal(lrcEval.startMax, 1.2);
  assert.equal(lrcEval.startBias, 0.25);
  assert.equal(lrcEval.endMae, null);
  assert.equal(lrcEval.within03, 25);
  assert.equal(lrcEval.within05, 50);
  assert.equal(lrcEval.within10, 75);
  assert.equal(lrcEval.worstLines[0].index, 3);

  const explicitEval = evaluateTrackSync(ref, pred, { trackName: "test_track", hasExplicitEnd: true });
  assert.equal(explicitEval.endMae, 0.7);
});

test("alignEvaluationPairs matches monotonic lines when Whisper output has extra or missing segments", () => {
  const ref = [
    { start: 10.0, text: "창밖의 빗소리가 조금씩 잦아들면" },
    { start: 16.0, text: "식어버린 찻잔 위로 밤의 끝이 내려앉아" },
    { start: 22.0, text: "가로등 불빛 아래 조용히 떠올라" },
  ];
  const rawWhisper = [
    { start: 10.3, text: "창밖의 빗소리가 조금씩" },
    { start: 14.0, text: "잡음 구간" },
    { start: 16.5, text: "식어버린 찻잔 위로 밤의 끝이" },
    { start: 22.4, text: "가로등 불빛 아래 떠올라" },
  ];

  const pairs = alignEvaluationPairs(ref, rawWhisper);
  assert.equal(pairs.length, 3);
  assert.deepEqual(pairs.map((p) => p.predIndex), [0, 2, 3]);
});

test("aggregateEvaluation, compareReports, and markdown formatters summarize multi-track A/B changes", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "alp-eval-dir-"));
  try {
    const refDir = path.join(tmpDir, "ref");
    const baseDir = path.join(tmpDir, "base");
    const currDir = path.join(tmpDir, "curr");
    fs.mkdirSync(refDir);
    fs.mkdirSync(baseDir);
    fs.mkdirSync(currDir);

    fs.writeFileSync(path.join(refDir, "song1.lrc"), "[00:10.00]첫 줄입니다\n[00:20.00]둘째 줄입니다\n", "utf8");
    fs.writeFileSync(path.join(baseDir, "song1.lrc"), "[00:11.00]첫 줄입니다\n[00:21.00]둘째 줄입니다\n", "utf8");
    fs.writeFileSync(path.join(currDir, "song1.lrc"), "[00:10.20]첫 줄입니다\n[00:20.20]둘째 줄입니다\n", "utf8");

    const baseReport = evaluatePathPair(refDir, baseDir);
    const currReport = evaluatePathPair(refDir, currDir);
    assert.equal(baseReport.summary.startMae, 1);
    assert.equal(currReport.summary.startMae, 0.2);

    const comparison = compareReports(baseReport, currReport);
    assert.equal(comparison.summaryDelta.startMae, -0.8);
    assert.equal(comparison.summaryDelta.within05, 100);
    assert.equal(comparison.trackDeltas.length, 1);

    const evalMd = formatEvaluationMarkdown(currReport);
    const compMd = formatComparisonMarkdown(comparison);
    assert.match(evalMd, /song1/);
    assert.match(compMd, /Benchmark A\/B Comparison/);
    assert.match(compMd, /-0\.800s/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("alignAndInterpolateLyrics includes structured alignment telemetry metrics", async () => {
  const officialLines = ["First line", "Second line part A", "Second line part B", "Third line", "Fourth line"];
  const whisperLyrics = [
    { id: "line_001", start: 5.0, end: 8.0, text: "First line" },
    { id: "line_002", start: 10.0, end: 18.0, text: "Second line merged" },
    { id: "line_003", start: 22.0, end: 25.0, text: "Third line" },
  ];

  const res = await alignAndInterpolateLyrics(
    {
      track: { title: "Metrics Song", duration: 40 },
      whisperLyrics,
      settings: { geminiApiKey: "dummy" },
      embeddedLyricsLines: officialLines,
    },
    {
      deps: {
        alignLyricsWithGemini: async () => [
          { official_index: 0, whisper_id: "line_001" },
          { official_index: 1, whisper_id: "line_002" },
          { official_index: 2, whisper_id: "line_002" }, // duplicate split
          { official_index: 3, whisper_id: "line_001" }, // reversal outlier -> invalidated -> interpolated
          { official_index: 4, whisper_id: "line_003" },
        ],
      },
    }
  );

  assert.equal(res.ok, true);
  assert.ok(res.metrics);
  assert.equal(res.metrics.matchedCount, 4);
  assert.equal(res.metrics.totalCount, 5);
  assert.equal(res.metrics.anchorMatchRate, 0.8);
  assert.equal(res.metrics.invalidatedCount, 1);
  assert.equal(res.metrics.duplicateSplitCount, 1);
  assert.equal(res.metrics.interpolatedCount, 1);
  assert.equal(typeof res.metrics.durationMs, "number");
});

test("computeCer normalizes punctuation/whitespace and handles edge cases", () => {
  const ref = [{ text: "Hello, World!" }, { text: "안녕 하세요." }];
  assert.equal(computeCer(ref, [{ text: "hello world" }, { text: "안녕하세요" }]), 0);
  // "helloworld안녕하세요" (15 chars) vs "helloworld안녕하세" (14 chars, 1 deletion)
  assert.equal(computeCer(ref, [{ text: "hello world" }, { text: "안녕하세" }]), 0.0667);
  assert.equal(computeCer([], [{ text: "anything" }]), null);
});

test("countNonVocalHallucinations detects intro, interlude, and outro hallucinations only", () => {
  const ref = [
    { start: 15.0, end: 20.0, text: "첫 줄" },
    { start: 40.0, end: 45.0, text: "둘째 줄" },
  ];
  const pred = [
    { start: 3.0, text: "전주 환각" }, // intro zone [0, 13] -> count
    { start: 14.5, text: "정상 인접" }, // near ref[0] -> ignore
    { start: 30.0, text: "간주 환각" }, // interlude zone [22, 38] -> count
    { start: 44.0, text: "정상" }, // inside ref[1] -> ignore
    { start: 60.0, text: "후주 환각" }, // outro zone [47, 70] -> count
  ];
  const res = countNonVocalHallucinations(ref, pred, { trackDuration: 70 });
  assert.equal(res.zoneCount, 3);
  assert.equal(res.count, 3);
});

test("evaluateTrackSync computes extended diagnostics, appQuality, and optional lineComparison", () => {
  const ref = [
    { start: 10.0, end: 13.0, text: "첫 번째 가사" },
    { start: 20.0, end: 23.0, text: "두 번째 가사" },
    { start: 30.0, end: 33.0, text: "세 번째 가사" },
  ];
  const pred = [
    { start: 10.1, end: 13.1, text: "첫 번째 가사", confidence: 0.8 },
    { start: 22.5, end: 25.5, text: "두 번째 가사", confidence: 0.1 }, // >2s
    { start: 36.0, end: 39.0, text: "세 번째", confidence: 0.0 }, // >5s + zero conf
  ];

  const ev = evaluateTrackSync(ref, pred, {
    trackName: "ext_track",
    trackDuration: 50,
    peakRssMb: 512.34,
    peakVramMb: 1024.56,
    includeAllLines: true,
  });

  assert.equal(ev.outliersGt2s, 2);
  assert.equal(ev.outliersGt5s, 1);
  assert.equal(ev.firstDriftLine, 1);
  assert.equal(ev.nonVocalHallucinationCount, 1); // 36.0s lands inside outro non-vocal zone [35, 50]
  assert.ok(ev.cer > 0);
  assert.equal(ev.appQuality.isLowConfidence, true);
  assert.equal(ev.peakRssMb, 512.3);
  assert.equal(ev.peakVramMb, 1024.6);
  assert.equal(ev.lineComparison.length, 3);
  assert.equal(ev.lineComparison[2].confidence, 0);

  const summary = aggregateEvaluation([ev]);
  assert.equal(summary.outliersGt2s, 2);
  assert.equal(summary.outliersGt5s, 1);
  assert.equal(summary.appWarningCount, 1);
  assert.equal(summary.peakRssMb, 512.3);
  assert.equal(summary.peakVramMb, 1024.6);
});

test("compareReports and formatComparisonMarkdown remain backward-compatible with legacy JSON reports", () => {
  const legacyBase = {
    meta: {},
    summary: {
      trackCount: 1,
      pairCount: 2,
      referenceCount: 2,
      startMae: 1.0,
      startP90: 1.5,
      endMae: null,
      within03: 0,
      within05: 0,
      within10: 50,
      anchorMatchRate: null,
      duplicateSplitCount: 0,
      invalidatedCount: 0,
      latencyMs: 1000,
    },
    tracks: [{ trackName: "song1", startMae: 1.0, within05: 0 }],
  };
  const curr = {
    meta: {},
    summary: {
      ...legacyBase.summary,
      startMae: 0.2,
      startMedian: 0.2,
      outliersGt2s: 0,
      outliersGt5s: 0,
      cer: 0.05,
      nonVocalHallucinationCount: 0,
      appWarningCount: 0,
      peakRssMb: 400,
      peakVramMb: null,
      latencyMs: 800,
    },
    tracks: [{ trackName: "song1", startMae: 0.2, within05: 100 }],
  };

  const comp = compareReports(legacyBase, curr);
  assert.equal(comp.summaryDelta.startMae, -0.8);
  assert.equal(comp.summaryDelta.latencyMs, -200);
  assert.equal(comp.summaryDelta.cer, null);
  assert.equal(comp.summaryDelta.peakRssMb, null);
  assert.equal(comp.summaryDelta.outliersGt2s, null);

  const md = formatComparisonMarkdown(comp);
  assert.match(md, /Benchmark A\/B Comparison/);
  assert.match(md, /-0\.800s/);
  assert.match(md, /\| CER \| - \| 0\.0500 \| - \|/);
  assert.match(md, /\| Total Latency \| 1000ms \| 800ms \| -200ms \|/);
});
