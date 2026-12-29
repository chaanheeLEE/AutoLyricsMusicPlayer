const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const {
  buildSearchQueries,
  calculateBigramSimilarity,
  scoreLyricsCandidate,
  matchesTrackMetadata,
  scrapeLyrics,
} = require("../src/main/services/lyrics-scraper");
const {
  loadLyricsFromSources,
  loadPlainTextFile,
  parseRawLyricsText,
} = require("../src/main/services/lyrics-sources");
const {
  alignAndInterpolateLyrics,
  rehomeEarlyRepeatedBlocks,
  invalidateTimeReversals,
  buildOfficialTimeMap,
  clampLyricDurations,
} = require("../src/main/helpers/lyrics-aligner");
const {
  GEMINI_FALLBACK_MODELS,
  buildModelFallbackChain,
  buildTranscriptionPrompt,
  formatOfficialLinesForPrompt,
  callGeminiApiWithRetry,
} = require("../src/main/services/gemini-service");

test("calculateBigramSimilarity supports Korean, English, and Japanese scripts", () => {
  const koA = "오늘 밤 별빛 아래서 너와 함께 걸어가네";
  const koB = "오늘 밤 별빛 아래서 너와 함께 걸어가";
  assert.ok(calculateBigramSimilarity(koA, koB) > 0.7);

  const jaA = "夜空に輝く星を見上げて君を想う";
  const jaB = "夜空に輝く星を見上げて君を思う";
  assert.ok(calculateBigramSimilarity(jaA, jaB) > 0.6);

  const enA = "Dancing under the neon lights tonight";
  assert.ok(calculateBigramSimilarity(jaA, enA) < 0.15);
});

test("buildSearchQueries builds deduplicated priority queries from artist, title, and customQuery", () => {
  assert.deepEqual(
    buildSearchQueries({ title: "Song.mp3", artist: "Artist" }, "  Manual Query  "),
    ["Manual Query"]
  );

  assert.deepEqual(
    buildSearchQueries({ title: "Spring Day (Official MV).flac", artist: "BTS" }),
    ["BTS Spring Day", "Spring Day"]
  );

  assert.deepEqual(
    buildSearchQueries({ title: "IU - Blueming [Live].mp3", artist: "IU" }),
    ["IU - Blueming", "Blueming"]
  );
});

test("alignAndInterpolateLyrics returns cancelled result when AbortSignal is aborted", async () => {
  const controller = new AbortController();
  controller.abort();

  const res = await alignAndInterpolateLyrics(
    {
      track: { title: "Test Song", duration: 180 },
      whisperLyrics: [{ id: "line_001", start: 1, end: 4, text: "hello world" }],
      settings: { geminiApiKey: "dummy-key" },
      embeddedLyricsLines: ["hello world", "second line"]
    },
    { signal: controller.signal }
  );

  assert.equal(res.ok, false);
  assert.equal(res.cancelled, true);
  assert.equal(res.error, "cancelled");
});

test("alignAndInterpolateLyrics falls back cleanly when Gemini returns zero valid matches", async () => {
  const whisperLyrics = [
    { id: "line_001", start: 1.0, end: 3.5, text: "first whisper line" },
    { id: "line_002", start: 4.0, end: 7.0, text: "second whisper line" }
  ];

  const res = await alignAndInterpolateLyrics(
    {
      track: { title: "Test Song", duration: 120 },
      whisperLyrics,
      settings: { geminiApiKey: "dummy-key" },
      embeddedLyricsLines: ["official line 1", "official line 2"]
    },
    {
      deps: {
        alignLyricsWithGemini: async () => [
          { official_index: 0, whisper_id: null },
          { official_index: 1, whisper_id: "non_existent" }
        ]
      }
    }
  );

  assert.equal(res.ok, true);
  assert.equal(res.source, "whisper");
  assert.equal(res.warning, "fallback_to_whisper");
  assert.equal(res.failureStage, "matching");
  assert.equal(res.errorCode, "no_valid_matches");
  assert.equal(res.lyrics.length, 2);
  assert.equal(res.lyrics[0].text, "first whisper line");
});

test("alignAndInterpolateLyrics classifies scrape failures and preserves Whisper fallback", async () => {
  const whisperLyrics = [
    { id: "line_001", start: 2.0, end: 5.0, text: "some lyric line" }
  ];

  const res = await alignAndInterpolateLyrics(
    {
      track: { title: "Unknown Song", duration: 150 },
      whisperLyrics,
      settings: { geminiApiKey: "dummy-key" }
    },
    {
      deps: {
        scrapeLyrics: async () => {
          throw new Error("LRCLIB request timed out after 12000ms");
        }
      }
    }
  );

  assert.equal(res.ok, true);
  assert.equal(res.source, "whisper");
  assert.equal(res.warning, "fallback_to_whisper");
  assert.equal(res.failureStage, "scrape");
  assert.equal(res.errorCode, "scrape_timeout");
  assert.equal(res.lyrics[0].text, "some lyric line");
});

test("alignAndInterpolateLyrics invalidates time reversals, splits duplicates, and interpolates gaps", async () => {
  const whisperLyrics = [
    { id: "line_001", start: 1.0, end: 5.0, text: "가나다라마바사" },
    { id: "line_002", start: 10.0, end: 13.0, text: "마지막 가사" }
  ];

  const res = await alignAndInterpolateLyrics(
    {
      track: { title: "Test Song", duration: 20 },
      whisperLyrics,
      settings: { geminiApiKey: "dummy-key" },
      embeddedLyricsLines: ["첫 번째 줄", "두 번째 줄", "중간 공백 가사", "네 번째 줄"]
    },
    {
      deps: {
        alignLyricsWithGemini: async () => [
          { official_index: 0, whisper_id: "line_001" },
          { official_index: 1, whisper_id: "line_001" }, // duplicate split
          { official_index: 2, whisper_id: "line_002" },
          { official_index: 3, whisper_id: "line_001" }  // time reversal -> invalidated & interpolated after 13.0
        ]
      }
    }
  );

  assert.equal(res.ok, true);
  assert.equal(res.source, "gemini");
  assert.equal(res.lyricsSource, "embedded");
  assert.equal(res.matchedCount, 3);
  assert.equal(res.totalCount, 4);
  assert.equal(res.lyrics.length, 4);
  assert.ok(res.lyrics[0].start === 1.0 && res.lyrics[0].end > 1.0);
  assert.ok(res.lyrics[1].start >= res.lyrics[0].end && res.lyrics[1].end <= 5.0);
  assert.equal(res.lyrics[2].start, 10.0);
  assert.equal(res.lyrics[3].start, 13.0);
  assert.equal(res.lyrics[3].end, 20);
});

test("buildModelFallbackChain preserves primary model first and deduplicates fallback models", () => {
  assert.deepEqual(GEMINI_FALLBACK_MODELS, [
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
    "gemini-3.8-flash",
  ]);
  assert.deepEqual(buildModelFallbackChain("gemini-3.5-flash-lite"), [
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
    "gemini-3.8-flash",
  ]);
  assert.deepEqual(buildModelFallbackChain("gemini-3.1-flash-lite"), [
    "gemini-3.1-flash-lite",
    "gemini-3.5-flash-lite",
    "gemini-3.8-flash",
  ]);
  assert.deepEqual(buildModelFallbackChain("gemini-3.8-flash"), [
    "gemini-3.8-flash",
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
  ]);
});

test("callGeminiApiWithRetry falls back to gemini-3.1-flash-lite on 503 high demand", async () => {
  const calledModels = [];
  const fallbacks = [];

  const result = await callGeminiApiWithRetry(
    "dummy-key",
    "contents",
    "sys",
    { type: "ARRAY" },
    "gemini-3.5-flash-lite",
    2,
    1,
    {
      generateContentFn: async ({ model }) => {
        calledModels.push(model);
        if (model === "gemini-3.5-flash-lite") {
          const err = new Error('{"error":{"code":503,"message":"This model is currently experiencing high demand.","status":"UNAVAILABLE"}}');
          err.status = 503;
          throw err;
        }
        return { text: JSON.stringify([{ official_index: 0, whisper_id: "line_001" }]) };
      },
      onFallback: (info) => fallbacks.push(info)
    }
  );

  assert.deepEqual(calledModels, [
    "gemini-3.5-flash-lite",
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite"
  ]);
  assert.equal(fallbacks.length, 1);
  assert.equal(fallbacks[0].fromModel, "gemini-3.5-flash-lite");
  assert.equal(fallbacks[0].toModel, "gemini-3.1-flash-lite");
  assert.deepEqual(result, [{ official_index: 0, whisper_id: "line_001" }]);
});

test("callGeminiApiWithRetry fails fast on 401 API_KEY_INVALID without fallback", async () => {
  const calledModels = [];

  await assert.rejects(
    () =>
      callGeminiApiWithRetry(
        "bad-key",
        "contents",
        "sys",
        { type: "ARRAY" },
        "gemini-3.5-flash-lite",
        2,
        1,
        {
          generateContentFn: async ({ model }) => {
            calledModels.push(model);
            const err = new Error("API_KEY_INVALID");
            err.status = 401;
            throw err;
          }
        }
      ),
    /API_KEY_INVALID/
  );

  assert.deepEqual(calledModels, ["gemini-3.5-flash-lite"]);
});

test("alignAndInterpolateLyrics classifies 503 high demand errors as gemini_overloaded", async () => {
  const res = await alignAndInterpolateLyrics(
    {
      track: { title: "Test Song", duration: 120 },
      whisperLyrics: [{ id: "line_001", start: 1.0, end: 3.5, text: "test lyric" }],
      settings: { geminiApiKey: "dummy-key" },
      embeddedLyricsLines: ["official test lyric"]
    },
    {
      deps: {
        alignLyricsWithGemini: async () => {
          throw new Error("Gemini API failed across models: 503 This model is currently experiencing high demand (UNAVAILABLE)");
        }
      }
    }
  );

  assert.equal(res.ok, true);
  assert.equal(res.source, "whisper");
  assert.equal(res.warning, "fallback_to_whisper");
  assert.equal(res.failureStage, "gemini");
  assert.equal(res.errorCode, "gemini_overloaded");
});

test("buildTranscriptionPrompt omits language hint for auto/null and includes it for explicit languages", () => {
  const autoDefault = buildTranscriptionPrompt(180, null);
  const autoExplicit = buildTranscriptionPrompt(180, "auto");
  assert.doesNotMatch(autoDefault, /언어 힌트/);
  assert.doesNotMatch(autoExplicit, /언어 힌트/);
  assert.match(autoDefault, /180\.00초/);

  const jaPrompt = buildTranscriptionPrompt(210, "ja");
  assert.match(jaPrompt, /언어 힌트/);
  assert.match(jaPrompt, /일본어\(ja\)/);
  assert.match(jaPrompt, /210\.00초/);
});

test("callGeminiApiWithRetry configures temperature 0 for deterministic alignment", async () => {
  let seenConfig = null;
  await callGeminiApiWithRetry(
    "dummy-key",
    "contents",
    "sys",
    { type: "ARRAY" },
    "gemini-3.5-flash-lite",
    1,
    1,
    {
      generateContentFn: async ({ config }) => {
        seenConfig = config;
        return { text: JSON.stringify([{ official_index: 0, whisper_id: "line_001" }]) };
      }
    }
  );
  assert.equal(seenConfig.temperature, 0);
});

test("alignAndInterpolateLyrics guards non-contiguous duplicate whisper_id and anchors leading nulls before first match", async () => {
  const whisperLyrics = [
    { id: "line_001", start: 10.0, end: 13.0, text: "First matched chorus" },
    { id: "line_002", start: 20.0, end: 23.0, text: "Closing verse line" }
  ];

  const res = await alignAndInterpolateLyrics(
    {
      track: { title: "Intro & Chorus Test", duration: 30 },
      whisperLyrics,
      settings: { geminiApiKey: "dummy-key" },
      embeddedLyricsLines: [
        "Opening line after long intro",
        "First matched chorus",
        "Bridge line gap",
        "Repeated chorus mistakenly reusing line_001",
        "Closing verse line"
      ]
    },
    {
      deps: {
        alignLyricsWithGemini: async () => [
          { official_index: 0, whisper_id: null },
          { official_index: 1, whisper_id: "line_001" },
          { official_index: 2, whisper_id: null },
          { official_index: 3, whisper_id: "line_001" }, // non-contiguous duplicate -> should NOT steal split from index 1
          { official_index: 4, whisper_id: "line_002" }
        ]
      }
    }
  );

  assert.equal(res.ok, true);
  assert.equal(res.source, "gemini");
  assert.equal(res.matchedCount, 2);
  // Leading null line is anchored just before 10.0s rather than 0.0s
  assert.ok(res.lyrics[0].start >= 7.0 && res.lyrics[0].end === 10.0);
  // Index 1 retains full [10.0, 13.0] window
  assert.equal(res.lyrics[1].start, 10.0);
  assert.equal(res.lyrics[1].end, 13.0);
  // Indices 2 & 3 interpolate monotonically inside 13.0..20.0
  assert.equal(res.lyrics[2].start, 13.0);
  assert.ok(res.lyrics[3].start > 13.0 && res.lyrics[3].end === 20.0);
  assert.equal(res.lyrics[4].start, 20.0);
  assert.equal(res.officialLyricsLines.length, 5);
});

test("scrapeLyrics prefers LRCLIB /api/get when exact match exists and falls back to /api/search on miss", async () => {
  const exactLyrics = ["Line 1 exact", "Line 2 exact", "Line 3 exact", "Line 4 exact", "Line 5 exact"].join("\n");
  let searchCalled = false;

  const exactRes = await scrapeLyrics(
    { title: "Night Sky", artist: "Luna", album: "Horizon", duration: 210 },
    [{ id: "line_001", start: 1, end: 3, text: "Line 1 exact Line 2 exact Line 3 exact Line 4 exact Line 5 exact" }],
    null,
    {
      fetchExactFn: async (params) => {
        assert.equal(params.artistName, "Luna");
        assert.equal(params.trackName, "Night Sky");
        assert.equal(params.duration, 210);
        return { artistName: "Luna", trackName: "Night Sky", plainLyrics: exactLyrics, duration: 210 };
      },
      fetchSearchFn: async () => {
        searchCalled = true;
        return [];
      }
    }
  );
  assert.equal(exactRes, exactLyrics);
  assert.equal(searchCalled, false);

  const fallbackRes = await scrapeLyrics(
    { title: "Night Sky", artist: "Luna", duration: 210 },
    [],
    null,
    {
      fetchExactFn: async () => null,
      fetchSearchFn: async () => {
        searchCalled = true;
        return [
          { artistName: "Luna", trackName: "Night Sky (TV Size)", duration: 90, plainLyrics: ["TV 1", "TV 2", "TV 3", "TV 4", "TV 5"].join("\n") },
          { artistName: "Luna", trackName: "Night Sky", duration: 211, plainLyrics: exactLyrics }
        ];
      }
    }
  );
  assert.equal(searchCalled, true);
  assert.equal(fallbackRes, exactLyrics);
});

test("loadLyricsFromSources detects UTF-8 BOM .txt plain sidecar lyrics", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "alp-txt-test-"));
  try {
    const audioPath = path.join(tmpDir, "Sample Song.mp3");
    const txtPath = path.join(tmpDir, "Sample Song.txt");
    await fs.writeFile(audioPath, "dummy-audio");
    await fs.writeFile(txtPath, "\uFEFF첫 번째 줄\n두 번째 줄\n\n세 번째 줄\n네 번째 줄", "utf8");

    const loaded = await loadPlainTextFile(audioPath);
    assert.ok(loaded);
    assert.equal(loaded.source, "txt_plain");
    assert.deepEqual(loaded.lyrics.map((l) => l.text), [
      "첫 번째 줄",
      "두 번째 줄",
      "세 번째 줄",
      "네 번째 줄"
    ]);

    const viaMulti = await loadLyricsFromSources(audioPath);
    assert.equal(viaMulti.source, "txt_plain");
    assert.equal(viaMulti.lyrics.length, 4);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("alignAndInterpolateLyrics exposes officialLyricsLines even when Gemini falls back to Whisper", async () => {
  const scrapedPlain = ["Alpha one", "Beta two", "Gamma three", "Delta four", "Epsilon five"].join("\n");
  const res = await alignAndInterpolateLyrics(
    {
      track: { title: "Fallback Test", duration: 100 },
      whisperLyrics: [{ id: "line_001", start: 1.0, end: 4.0, text: "Alpha one Beta two" }],
      settings: { geminiApiKey: "dummy-key" }
    },
    {
      deps: {
        scrapeLyrics: async () => scrapedPlain,
        alignLyricsWithGemini: async () => {
          throw new Error("503 UNAVAILABLE");
        }
      }
    }
  );

  assert.equal(res.ok, true);
  assert.equal(res.warning, "fallback_to_whisper");
  assert.deepEqual(res.officialLyricsLines, ["Alpha one", "Beta two", "Gamma three", "Delta four", "Epsilon five"]);
});

test("alignAndInterpolateLyrics preserves explicit plainLyricsSource and keeps embedded fallback when omitted", async () => {
  const baseInput = {
    track: { title: "Source Tag Test", duration: 100 },
    whisperLyrics: [{ id: "line_001", start: 1.0, end: 4.0, text: "First line" }],
    settings: { geminiApiKey: "dummy-key" },
    embeddedLyricsLines: ["First line"]
  };
  const fakeDeps = {
    deps: {
      alignLyricsWithGemini: async () => [{ official_index: 0, whisper_id: "line_001" }]
    }
  };

  const defaultRes = await alignAndInterpolateLyrics(baseInput, fakeDeps);
  assert.equal(defaultRes.ok, true);
  assert.equal(defaultRes.lyricsSource, "embedded");

  const txtRes = await alignAndInterpolateLyrics(
    { ...baseInput, plainLyricsSource: "txt_plain" },
    fakeDeps
  );
  assert.equal(txtRes.ok, true);
  assert.equal(txtRes.lyricsSource, "txt_plain");

  const cachedWebRes = await alignAndInterpolateLyrics(
    { ...baseInput, plainLyricsSource: "lrclib_cached" },
    fakeDeps
  );
  assert.equal(cachedWebRes.ok, true);
  assert.equal(cachedWebRes.lyricsSource, "lrclib_cached");
});

test("lyrics-aligner post-processing helpers invalidate inversions, build contiguous time maps, and clamp durations", () => {
  const whisperMap = new Map([
    ["w1", { id: "w1", start: 2.0, end: 6.0 }],
    ["w2", { id: "w2", start: 10.0, end: 12.0 }]
  ]);
  const alignment = [
    { official_index: 0, whisper_id: "w1" },
    { official_index: 1, whisper_id: "w1" },
    { official_index: 2, whisper_id: "w2" },
    { official_index: 3, whisper_id: "w1" }, // reversal
    { official_index: 4, whisper_id: "missing" }
  ];

  invalidateTimeReversals(alignment, whisperMap);
  assert.equal(alignment[3].whisper_id, null);
  assert.equal(alignment[4].whisper_id, null);

  const timeMap = buildOfficialTimeMap(alignment, whisperMap, ["Short", "Longer line", "Third", "Fourth", "Fifth"]);
  assert.equal(timeMap.size, 3);
  assert.equal(timeMap.get(0).start, 2.0);
  assert.equal(timeMap.get(1).end, 6.0);
  assert.equal(timeMap.get(2).start, 10.0);

  const clamped = [
    { id: "x", start: 19.9, end: 25.0, text: "End clamped" },
    { id: "y", start: 5.0, end: 5.05, text: "Too short" }
  ];
  clampLyricDurations(clamped, 20.0);
  assert.equal(clamped[0].id, "align_001");
  assert.equal(clamped[0].end, 20.0);
  assert.equal(clamped[0].start, 19.2);
  assert.equal(clamped[1].id, "align_002");
  assert.equal(clamped[1].end, 5.8);
});

test("parseRawLyricsText handles BOM LRC, >=3 plain lines, and rejects too-short text", () => {
  const lrc = parseRawLyricsText("\uFEFF[00:01.00]First\n[00:04.00]Second", { lrcSource: "embedded_lrc" });
  assert.equal(lrc.source, "embedded_lrc");
  assert.equal(lrc.lyrics.length, 2);

  const plain = parseRawLyricsText("One\n\nTwo\nThree", { plainSource: "txt_plain", plainIdPrefix: "txt" });
  assert.equal(plain.source, "txt_plain");
  assert.equal(plain.lyrics[0].id, "txt_001");
  assert.equal(plain.lyrics.length, 3);

  assert.equal(parseRawLyricsText("Only one\nTwo"), null);
});

test("scoreLyricsCandidate rejects low-similarity candidates and scores matching duration positively", () => {
  const lines = ["Hello world tonight", "Dancing under lights", "Feel the rhythm now", "Sing along with me", "Never fade away"].join("\n");
  const rejected = scoreLyricsCandidate(
    { artistName: "A", trackName: "B", plainLyrics: lines, duration: 180 },
    { whisperText: "completely different korean lyrics 안녕하세요", hasWhisper: true, trackDuration: 180 }
  );
  assert.equal(rejected, null);

  const accepted = scoreLyricsCandidate(
    { artistName: "A", trackName: "B", plainLyrics: lines, duration: 181 },
    { whisperText: "Hello world tonight Dancing under lights", hasWhisper: true, trackDuration: 180 }
  );
  assert.ok(accepted);
  assert.equal(accepted.durationDiff, 1);
  assert.ok(accepted.score > accepted.similarity);
});

test("invalidateTimeReversals keeps main chronological sequence and removes future-chorus jump outliers", async () => {
  const officialLines = Array.from({ length: 39 }, (_, idx) => `Official line ${idx}`);
  const whisperLyrics = [
    { id: "line_023", start: 78.0, end: 82.0, text: "line 16" },
    { id: "line_025", start: 85.3, end: 90.0, text: "line 18" },
    { id: "line_027", start: 92.08, end: 98.0, text: "line 19" },
    { id: "line_029", start: 102.96, end: 112.0, text: "line 20-21" },
    { id: "line_031", start: 120.8, end: 128.0, text: "line 24-25" },
    { id: "line_033", start: 136.56, end: 141.0, text: "chorus jump 1" },
    { id: "line_035", start: 145.08, end: 155.0, text: "line 29-30" },
    { id: "line_038", start: 177.16, end: 185.0, text: "line 31-32" },
    { id: "line_040", start: 191.0, end: 195.0, text: "line 34-35" },
    { id: "line_041", start: 196.18, end: 202.0, text: "line 37" }
  ];

  // Reproduces real log: future-chorus jumps at 17 (136.56s), 22-23 (177.16s), 27-28 (196.18s)
  const alignmentFromGemini = officialLines.map((_, idx) => ({ official_index: idx, whisper_id: null }));
  const assign = (idx, wId) => { alignmentFromGemini[idx].whisper_id = wId; };
  assign(16, "line_023");
  assign(17, "line_033"); // jump -> should be invalidated
  assign(18, "line_025"); // 85.3s -> must survive
  assign(19, "line_027"); // 92.08s -> must survive
  assign(20, "line_029"); // 102.96s -> must survive
  assign(21, "line_029");
  assign(22, "line_038"); // premature jump -> should be invalidated
  assign(23, "line_038");
  assign(24, "line_031"); // 120.8s -> must survive
  assign(25, "line_031");
  assign(27, "line_041"); // premature jump -> should be invalidated
  assign(28, "line_041");
  assign(29, "line_035"); // 145.08s -> must survive
  assign(30, "line_035");
  assign(31, "line_038"); // real owner at 177.16s -> must survive
  assign(32, "line_038");
  assign(34, "line_040"); // 191.0s -> must survive
  assign(35, "line_040");
  assign(37, "line_041"); // real owner at 196.18s -> must survive

  const res = await alignAndInterpolateLyrics(
    {
      track: { title: "Chorus Jump Recovery", duration: 220 },
      whisperLyrics,
      settings: { geminiApiKey: "dummy-key" },
      embeddedLyricsLines: officialLines
    },
    {
      deps: {
        alignLyricsWithGemini: async () => alignmentFromGemini.map((x) => ({ ...x }))
      }
    }
  );

  assert.equal(res.ok, true);
  assert.equal(res.lyrics.length, officialLines.length);
  // Real matches 18..21, 24..25, 29..32, 37 stay anchored to their real timestamps (not wiped)
  assert.equal(res.lyrics[18].start, 85.3);
  assert.equal(res.lyrics[19].start, 92.08);
  assert.equal(res.lyrics[20].start, 102.96);
  assert.equal(res.lyrics[24].start, 120.8);
  assert.equal(res.lyrics[29].start, 145.08);
  assert.equal(res.lyrics[31].start, 177.16);
  assert.equal(res.lyrics[37].start, 196.18);
  // Outlier 17, 22-23, 27-28 are interpolated monotonically within their surrounding anchors
  assert.ok(res.lyrics[17].start >= 82.0 && res.lyrics[17].end <= 85.3);
  assert.ok(res.lyrics[22].start >= 112.0 && res.lyrics[23].end <= 120.8);
  assert.ok(res.lyrics[27].start >= 128.0 && res.lyrics[28].end <= 145.08);

  for (let i = 1; i < res.lyrics.length; i++) {
    assert.ok(res.lyrics[i].start >= res.lyrics[i - 1].start, `non-monotonic at ${i}`);
  }
});

test("buildOfficialTimeMap splits duplicate whisper_id using word silence boundaries over blind char ratio", () => {
  const whisperMap = new Map([
    [
      "w_dup",
      {
        id: "w_dup",
        start: 10.0,
        end: 18.0,
        text: "Alpha beta gamma delta",
        words: [
          { start: 10.0, end: 10.5, text: "Alpha" },
          { start: 10.6, end: 11.2, text: "beta" },
          { start: 14.5, end: 15.1, text: "gamma" },
          { start: 15.2, end: 18.0, text: "delta" },
        ],
      },
    ],
  ]);

  const timeMap = buildOfficialTimeMap(
    [
      { official_index: 0, whisper_id: "w_dup" },
      { official_index: 1, whisper_id: "w_dup" },
    ],
    whisperMap,
    ["Alpha beta", "gamma delta"]
  );

  assert.equal(timeMap.get(0).start, 10.0);
  assert.equal(timeMap.get(0).end, 11.2);
  assert.equal(timeMap.get(1).start, 14.5);
  assert.equal(timeMap.get(1).end, 18.0);
});

test("alignAndInterpolateLyrics snaps missing interlude line to unused Whisper segment", async () => {
  const whisperLyrics = [
    { id: "line_001", start: 70.0, end: 76.9, text: "Verse one closing line" },
    { id: "line_002", start: 110.1, end: 114.2, text: "Unmatched verse two opening" },
    { id: "line_003", start: 116.2, end: 121.0, text: "Verse two second line" },
  ];

  const res = await alignAndInterpolateLyrics(
    {
      track: { title: "Interlude Snap Test", duration: 150 },
      whisperLyrics,
      settings: { geminiApiKey: "dummy-key" },
      embeddedLyricsLines: [
        "Verse one closing line",
        "Verse two opening line",
        "Verse two second line",
      ],
    },
    {
      deps: {
        alignLyricsWithGemini: async () => [
          { official_index: 0, whisper_id: "line_001" },
          { official_index: 1, whisper_id: null },
          { official_index: 2, whisper_id: "line_003" },
        ],
      },
    }
  );

  assert.equal(res.ok, true);
  assert.equal(res.lyrics[1].start, 110.1);
  assert.equal(res.lyrics[1].end, 114.2);
});

test("alignAndInterpolateLyrics right-aligns long interior instrumental gap when no unused Whisper segment exists", async () => {
  const whisperLyrics = [
    { id: "line_001", start: 10.0, end: 13.0, text: "Line zero" },
    { id: "line_002", start: 14.0, end: 17.0, text: "Verse one end" },
    { id: "line_003", start: 55.0, end: 58.0, text: "Verse two second line" },
  ];

  const res = await alignAndInterpolateLyrics(
    {
      track: { title: "Long Interlude Fallback Test", duration: 90 },
      whisperLyrics,
      settings: { geminiApiKey: "dummy-key" },
      embeddedLyricsLines: [
        "Line zero",
        "Verse one end",
        "Missed verse two first line",
        "Verse two second line",
      ],
    },
    {
      deps: {
        alignLyricsWithGemini: async () => [
          { official_index: 0, whisper_id: "line_001" },
          { official_index: 1, whisper_id: "line_002" },
          { official_index: 2, whisper_id: null },
          { official_index: 3, whisper_id: "line_003" },
        ],
      },
    }
  );

  assert.equal(res.ok, true);
  // Right-aligned near 55.0s instead of starting at 17.0s
  assert.ok(res.lyrics[2].start >= 51.0 && res.lyrics[2].end === 55.0, `unexpected window: ${res.lyrics[2].start}..${res.lyrics[2].end}`);
});

test("alignAndInterpolateLyrics ignores implausibly narrow partial unused envelope for leading gaps", async () => {
  const whisperLyrics = [
    { id: "line_001", start: 28.3, end: 29.8, text: "tiny noise snippet" },
    { id: "line_002", start: 30.0, end: 34.0, text: "Matched line four" },
    { id: "line_003", start: 34.2, end: 38.2, text: "Matched line five" },
  ];

  const res = await alignAndInterpolateLyrics(
    {
      track: { title: "Narrow Partial Envelope Guard", duration: 60 },
      whisperLyrics,
      settings: { geminiApiKey: "dummy-key" },
      embeddedLyricsLines: [
        "Missing opening one",
        "Missing opening two",
        "Missing opening three",
        "Matched line four",
        "Matched line five",
      ],
    },
    {
      deps: {
        alignLyricsWithGemini: async () => [
          { official_index: 0, whisper_id: null },
          { official_index: 1, whisper_id: null },
          { official_index: 2, whisper_id: null },
          { official_index: 3, whisper_id: "line_002" },
          { official_index: 4, whisper_id: "line_003" },
        ],
      },
    }
  );

  assert.equal(res.ok, true);
  assert.ok(res.lyrics[0].start < 25.0, `expected line 0 before 25.0s, got ${res.lyrics[0].start}`);
  assert.equal(res.lyrics[2].end, 30.0);
});

test("rehomeEarlyRepeatedBlocks moves prematurely matched chorus block to trailing repeat and snaps original chorus", async () => {
  const officialLines = [
    "Verse 1 line 0", "Verse 1 line 1", "Verse 1 line 2", "Verse 1 line 3",
    "Chorus line A", "Chorus line B", "Chorus line C", "Chorus line D",
    "Verse 2 line 8", "Verse 2 line 9", "Verse 2 line 10", "Verse 2 line 11",
    "Chorus line A", "Chorus line B", "Chorus line C", "Chorus line D",
    "Bridge line 16", "Bridge line 17",
    "Chorus line A", "Chorus line B", "Chorus line C", "Chorus line D",
  ];
  const whisperLyrics = [
    { id: "w0", start: 23.0, end: 26.0, text: "v1 0" },
    { id: "w4", start: 36.0, end: 39.0, text: "c1 A" },
    { id: "w11", start: 82.0, end: 85.0, text: "v2 11" },
    { id: "w_u0", start: 86.0, end: 89.0, text: "c2 A unused" },
    { id: "w_u1", start: 89.5, end: 92.5, text: "c2 B unused" },
    { id: "w_u2", start: 93.0, end: 96.0, text: "c2 C unused" },
    { id: "w_u3", start: 99.0, end: 102.0, text: "c2 D unused" },
    { id: "w_b0", start: 105.9, end: 109.0, text: "bridge 16" },
    { id: "w_b1", start: 112.6, end: 116.0, text: "bridge 17" },
    { id: "w_c3_0", start: 119.6, end: 122.5, text: "c3 A" },
    { id: "w_c3_1", start: 123.0, end: 125.8, text: "c3 B" },
    { id: "w_c3_2", start: 126.1, end: 129.0, text: "c3 C" },
    { id: "w_c3_3", start: 129.5, end: 133.0, text: "c3 D" },
  ];

  const alignmentFromGemini = officialLines.map((_, idx) => ({ official_index: idx, whisper_id: null }));
  alignmentFromGemini[0].whisper_id = "w0";
  alignmentFromGemini[4].whisper_id = "w4";
  alignmentFromGemini[11].whisper_id = "w11";
  // Prematurely assigns Chorus 3 timestamps to Chorus 2 (12..15) while Chorus 3 (18..21) is left null
  alignmentFromGemini[12].whisper_id = "w_c3_0";
  alignmentFromGemini[13].whisper_id = "w_c3_1";
  alignmentFromGemini[14].whisper_id = "w_c3_2";
  alignmentFromGemini[15].whisper_id = "w_c3_3";
  alignmentFromGemini[16].whisper_id = "w_b0";
  alignmentFromGemini[17].whisper_id = "w_b1";

  const res = await alignAndInterpolateLyrics(
    {
      track: { title: "3-Chorus Rehome Test", duration: 180 },
      whisperLyrics,
      settings: { geminiApiKey: "dummy-key" },
      embeddedLyricsLines: officialLines,
    },
    {
      deps: {
        alignLyricsWithGemini: async () => alignmentFromGemini.map((x) => ({ ...x })),
      },
    }
  );

  assert.equal(res.ok, true);
  assert.equal(res.metrics.invalidatedCount, 0);
  // Bridge 16..17 kept intact
  assert.equal(res.lyrics[16].start, 105.9);
  assert.equal(res.lyrics[17].start, 112.6);
  // Chorus 3 (18..21) receives 119.6..129.5
  assert.equal(res.lyrics[18].start, 119.6);
  assert.equal(res.lyrics[21].start, 129.5);
  // Chorus 2 (12..15) snaps cleanly to unused segments 86..99
  assert.equal(res.lyrics[12].start, 86.0);
  assert.equal(res.lyrics[15].start, 99.0);
});

test("invalidateTimeReversals penalizes tail-saturated premature jumps against valid non-saturated anchors", () => {
  const whisperMap = new Map([
    ["w1", { id: "w1", start: 20.0, end: 23.0 }],
    ["w11", { id: "w11", start: 80.0, end: 84.0 }],
    ["w_b0", { id: "w_b0", start: 105.0, end: 109.0 }],
    ["w_b1", { id: "w_b1", start: 112.0, end: 116.0 }],
    ["w_end0", { id: "w_end0", start: 119.0, end: 122.0 }],
    ["w_end1", { id: "w_end1", start: 123.0, end: 125.5 }],
    ["w_end2", { id: "w_end2", start: 126.0, end: 128.5 }],
    ["w_end3", { id: "w_end3", start: 129.0, end: 132.0 }],
  ]);

  const alignment = [
    { official_index: 1, whisper_id: "w1" },
    { official_index: 11, whisper_id: "w11" },
    // 4-line premature jump into >= 88% tail with 6..9 lines still remaining
    { official_index: 12, whisper_id: "w_end0" },
    { official_index: 13, whisper_id: "w_end1" },
    { official_index: 14, whisper_id: "w_end2" },
    { official_index: 15, whisper_id: "w_end3" },
    { official_index: 16, whisper_id: "w_b0" },
    { official_index: 17, whisper_id: "w_b1" },
  ];

  const { invalidatedCount } = invalidateTimeReversals(alignment, whisperMap, 22);
  assert.equal(invalidatedCount, 4);
  assert.equal(alignment.find((a) => a.official_index === 16).whisper_id, "w_b0");
  assert.equal(alignment.find((a) => a.official_index === 17).whisper_id, "w_b1");
  assert.equal(alignment.find((a) => a.official_index === 12).whisper_id, null);
});

test("formatOfficialLinesForPrompt tags only repeated lines with occurrence counters", () => {
  const formatted = formatOfficialLinesForPrompt([
    "Unique opening",
    "Repeated chorus!",
    "Unique middle",
    "Repeated chorus",
  ]);

  assert.deepEqual(formatted, [
    "0. Unique opening",
    "1. Repeated chorus! [반복 1/2]",
    "2. Unique middle",
    "3. Repeated chorus [반복 2/2]",
  ]);
});

test("scrapeLyrics forwards timeoutMs and filters mismatched candidates when strictMetadataMatch is enabled", async () => {
  const seenOptions = [];
  const track = { title: "Midnight Bloom", artist: "Luna Park", duration: 200 };
  const sampleLyrics = ["Line 1", "Line 2", "Line 3", "Line 4", "Line 5"].join("\n");

  const mismatchedOnly = await scrapeLyrics(track, [], null, {
    timeoutMs: 4500,
    strictMetadataMatch: true,
    fetchExactFn: async (_q, opts) => {
      seenOptions.push({ fn: "exact", timeoutMs: opts.timeoutMs });
      return null;
    },
    fetchSearchFn: async (_q, opts) => {
      seenOptions.push({ fn: "search", timeoutMs: opts.timeoutMs });
      return [
        { artistName: "Other Singer", trackName: "Different Title", duration: 200, plainLyrics: sampleLyrics },
        { artistName: "Luna Park", trackName: "Midnight Bloom", duration: 240, plainLyrics: sampleLyrics },
        { artistName: "Luna Park", trackName: "Midnight Bloom (Live)", duration: 204, plainLyrics: sampleLyrics }
      ];
    }
  });

  assert.equal(mismatchedOnly, sampleLyrics);
  assert.ok(seenOptions.every((o) => o.timeoutMs === 4500));
  assert.equal(matchesTrackMetadata(track, { artistName: "Other", trackName: "Midnight Bloom" }, 5), false);
  assert.equal(matchesTrackMetadata(track, { artistName: "Luna Park", trackName: "Midnight Bloom" }, 20), false);
  assert.equal(matchesTrackMetadata(track, { artistName: "Luna Park", trackName: "Midnight Bloom" }, 4), true);
});

test("alignAndInterpolateLyrics rejects whitespace API key and filters out-of-range/duplicate official_index", async () => {
  const blankRes = await alignAndInterpolateLyrics({
    track: { title: "Song", duration: 60 },
    whisperLyrics: [{ id: "line_001", start: 0, end: 2, text: "Hello" }],
    settings: { geminiApiKey: "   " }
  });
  assert.deepEqual(blankRes, { ok: false, error: "missing_api_key" });

  const invalidOnlyRes = await alignAndInterpolateLyrics(
    {
      track: { title: "Song", duration: 60 },
      whisperLyrics: [{ id: "line_001", start: 0, end: 2, text: "Hello" }],
      settings: { geminiApiKey: "valid-key" },
      embeddedLyricsLines: ["Line 1", "Line 2"]
    },
    {
      deps: {
        alignLyricsWithGemini: async () => [
          { official_index: -1, whisper_id: "line_001" },
          { official_index: 99, whisper_id: "line_001" },
          { official_index: 1.5, whisper_id: "line_001" }
        ]
      }
    }
  );
  assert.equal(invalidOnlyRes.warning, "fallback_to_whisper");
  assert.equal(invalidOnlyRes.errorCode, "no_valid_matches");

  const dedupRes = await alignAndInterpolateLyrics(
    {
      track: { title: "Song", duration: 60 },
      whisperLyrics: [
        { id: "line_001", start: 1, end: 3, text: "Line 1" },
        { id: "line_002", start: 4, end: 6, text: "Line 2" }
      ],
      settings: { geminiApiKey: "valid-key" },
      embeddedLyricsLines: ["Line 1", "Line 2"]
    },
    {
      deps: {
        alignLyricsWithGemini: async () => [
          { official_index: 0, whisper_id: "line_001" },
          { official_index: 0, whisper_id: "line_002" },
          { official_index: 99, whisper_id: "line_002" }
        ]
      }
    }
  );
  assert.equal(dedupRes.ok, true);
  assert.equal(dedupRes.matchedCount, 1);
  assert.equal(dedupRes.totalCount, 2);

  // When null or nonexistent whisper_id precedes a valid match for the same official_index, valid match must win
  const nullFirstRes = await alignAndInterpolateLyrics(
    {
      track: { title: "Song", duration: 60 },
      whisperLyrics: [
        { id: "line_001", start: 2, end: 5, text: "Line 1" }
      ],
      settings: { geminiApiKey: "valid-key" },
      embeddedLyricsLines: ["Line 1", "Line 2"]
    },
    {
      deps: {
        alignLyricsWithGemini: async () => [
          { official_index: 0, whisper_id: null },
          { official_index: 0, whisper_id: "missing_id" },
          { official_index: 0, whisper_id: "line_001" }
        ]
      }
    }
  );
  assert.equal(nullFirstRes.ok, true);
  assert.equal(nullFirstRes.source, "gemini");
  assert.equal(nullFirstRes.matchedCount, 1);
  assert.equal(nullFirstRes.lyrics[0].start, 2);
});
