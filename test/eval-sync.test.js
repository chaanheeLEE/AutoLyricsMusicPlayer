const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  parseVtt,
  loadLyricsDocument,
  alignEvaluationPairs,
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
