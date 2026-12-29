const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const os = require("node:os");
const path = require("node:path");

function loadWithElectronMock(modulePath) {
  const originalLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === "electron") {
      return {
        app: {
          getPath: () => path.join(os.tmpdir(), "alp-sec-test-userdata")
        }
      };
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    const resolved = require.resolve(modulePath);
    delete require.cache[resolved];
    return require(modulePath);
  } finally {
    Module._load = originalLoad;
  }
}

const { replaceFileSafely, insertGlobalLyricsIntoFfmetadata } = require("../src/main/services/lyrics-tagger");
const { parseFfmetadata } = require("../src/main/services/lyrics-sources");
const { isSupportedModelId, getModelDir, deleteModel } = require("../src/main/services/model-manager");
const { alignAndInterpolateLyrics } = require("../src/main/helpers/lyrics-aligner");
const { parseSha256Sums } = loadWithElectronMock("../src/main/services/cuda-manager");
const { isSafeCacheKey, getCachePath, loadLyricsCache, saveLyricsCache, deleteTrackCache } = loadWithElectronMock("../src/main/helpers/cache-manager");

test("replaceFileSafely preserves original on lock failure and restores backup on replace failure", async () => {
  // 1) Locked original: backup rename fails, original untouched, temp cleaned up
  const calls1 = [];
  const fsLocked = {
    rename: async (from, to) => {
      calls1.push(["rename", from, to]);
      throw Object.assign(new Error("EPERM"), { code: "EPERM" });
    },
    unlink: async (target) => {
      calls1.push(["unlink", target]);
    }
  };
  const res1 = await replaceFileSafely("/m/song.mp3", "/m/.temp.mp3", fsLocked);
  assert.equal(res1.ok, false);
  assert.match(res1.error, /file_in_use_or_locked/);
  assert.deepEqual(calls1.filter((c) => c[0] === "unlink"), [["unlink", "/m/.temp.mp3"]]);

  // 2) Second rename fails: restores backup back to original path
  const calls2 = [];
  const fsRestore = {
    rename: async (from, to) => {
      calls2.push(["rename", from, to]);
      if (from === "/m/.temp.mp3") {
        throw Object.assign(new Error("EXDEV"), { code: "EXDEV" });
      }
    },
    unlink: async (target) => {
      calls2.push(["unlink", target]);
    }
  };
  const res2 = await replaceFileSafely("/m/song.mp3", "/m/.temp.mp3", fsRestore);
  assert.equal(res2.ok, false);
  assert.match(res2.error, /file_replace_failed/);
  const restoreCall = calls2.find((c) => c[0] === "rename" && c[2] === "/m/song.mp3" && c[1].includes(".backup_embed_"));
  assert.ok(restoreCall, "backup must be restored to original path");
  assert.equal(calls2.some((c) => c[0] === "unlink" && c[1].includes(".backup_embed_")), false);

  // 3) Both second and third rename fail: keeps backup intact without unlinking it
  const calls3 = [];
  const fsRestoreFail = {
    rename: async (from, to) => {
      calls3.push(["rename", from, to]);
      if (from === "/m/.temp.mp3" || from.includes(".backup_embed_")) {
        throw Object.assign(new Error("EPERM"), { code: "EPERM" });
      }
    },
    unlink: async (target) => {
      calls3.push(["unlink", target]);
    }
  };
  const res3 = await replaceFileSafely("/m/song.mp3", "/m/.temp.mp3", fsRestoreFail);
  assert.equal(res3.ok, false);
  assert.match(res3.error, /file_replace_failed_backup_kept/);
  assert.equal(calls3.some((c) => c[0] === "unlink" && c[1].includes(".backup_embed_")), false);
});

test("insertGlobalLyricsIntoFfmetadata inserts lyrics before CHAPTER/STREAM sections", () => {
  const existing = [
    ";FFMETADATA1",
    "title=Album With Chapters",
    "lyrics=Old global lyrics",
    "[CHAPTER]",
    "TIMEBASE=1/1000",
    "START=0",
    "END=10000",
    "title=Chapter 1",
    "lyrics=Keep chapter lyric"
  ].join("\n");

  const nextMeta = insertGlobalLyricsIntoFfmetadata(existing, "[00:01.00]New global lyric");
  const lyricsIdx = nextMeta.indexOf("LYRICS=");
  const chapterIdx = nextMeta.indexOf("[CHAPTER]");
  assert.ok(lyricsIdx !== -1 && chapterIdx !== -1 && lyricsIdx < chapterIdx);

  const globalOnlyMeta = nextMeta.slice(0, chapterIdx);
  const parsedGlobal = parseFfmetadata(globalOnlyMeta);
  assert.equal(parsedGlobal.lyrics, "[00:01.00]New global lyric");
  assert.equal(nextMeta.includes("lyrics=Keep chapter lyric"), true);
});

test("model-manager blocks unsupported and Windows backslash traversal modelIds", async () => {
  assert.equal(isSupportedModelId("small"), true);
  assert.equal(isSupportedModelId("..\\..\\Desktop\\target"), false);
  assert.throws(() => getModelDir("..\\..\\Desktop\\target"), /invalid_model_id/);
  assert.deepEqual(
    await deleteModel("..\\..\\Desktop\\target"),
    { ok: false, modelId: "..\\..\\Desktop\\target", error: "invalid_model_id" }
  );

  // Drive-root HUGGINGFACE_HUB_CACHE (e.g. C:\) must not reject valid child model dirs
  const origHfHome = process.env.HF_HOME;
  const origHubCache = process.env.HUGGINGFACE_HUB_CACHE;
  try {
    delete process.env.HF_HOME;
    process.env.HUGGINGFACE_HUB_CACHE = process.platform === "win32" ? "C:\\" : "/";
    const rootModelDir = getModelDir("small");
    assert.ok(rootModelDir.includes("models--Systran--faster-whisper-small"));
  } finally {
    if (origHfHome === undefined) delete process.env.HF_HOME;
    else process.env.HF_HOME = origHfHome;
    if (origHubCache === undefined) delete process.env.HUGGINGFACE_HUB_CACHE;
    else process.env.HUGGINGFACE_HUB_CACHE = origHubCache;
  }
});

test("cache-manager rejects path traversal cacheKeys", async () => {
  assert.equal(isSafeCacheKey("abc123def456"), true);
  assert.equal(isSafeCacheKey("../settings"), false);
  assert.equal(isSafeCacheKey("..\\settings"), false);
  assert.throws(() => getCachePath("../settings"), /invalid_cache_key/);
  assert.equal(await loadLyricsCache({ cacheKey: "../settings" }), null);
  assert.deepEqual(await saveLyricsCache({ track: { cacheKey: "../settings" }, lyrics: [] }), { ok: false, error: "invalid_cache_key" });
  assert.deepEqual(await deleteTrackCache({ cacheKey: "..\\settings" }), { ok: false, error: "invalid_cache_key" });
});

test("parseSha256Sums extracts exact matching lowercase SHA-256 hash", () => {
  const hash = "a".repeat(64);
  const sums = [
    `${"b".repeat(64)}  AutoLyricsPlayer Setup 1.2.3.exe`,
    `${hash} *cuda-runtime-win64.zip`
  ].join("\n");
  assert.equal(parseSha256Sums(sums, "cuda-runtime-win64.zip"), hash);
  assert.equal(parseSha256Sums(sums, "missing.zip"), null);
  assert.equal(parseSha256Sums("bad line", "cuda-runtime-win64.zip"), null);
});

test("alignAndInterpolateLyrics omits stack traces and redacts API keys from returned errors", async () => {
  const secretKey = "AIzaTestSecretKey12345";
  const res = await alignAndInterpolateLyrics(
    {
      track: { title: "Song", duration: 60 },
      whisperLyrics: [{ id: "line_001", start: 0, end: 2, text: "Hello" }],
      settings: { geminiApiKey: secretKey },
      embeddedLyricsLines: ["Hello"]
    },
    {
      deps: {
        alignLyricsWithGemini: async () => {
          const err = new Error(`upstream failed with key ${secretKey}`);
          err.stack = "Error: internal\n    at secretFn (/internal/path.js:12:34)";
          throw err;
        }
      }
    }
  );
  assert.equal(res.warning, "fallback_to_whisper");
  assert.equal(res.errorDetail.includes("internal/path.js"), false);
  assert.equal(res.errorDetail.includes(secretKey), false);
  assert.equal(res.errorMessage.includes(secretKey), false);
  assert.match(res.errorDetail, /\*\*\*/);
});

test("renderer CSS and HTML exclude external font CDN URLs and enforce local CSP", () => {
  const variablesCssPath = path.join(__dirname, "..", "src", "renderer", "css", "variables.css");
  const indexHtmlPath = path.join(__dirname, "..", "src", "renderer", "index.html");
  const floatingHtmlPath = path.join(__dirname, "..", "src", "renderer", "floating.html");

  const variablesCss = fs.readFileSync(variablesCssPath, "utf8");
  const indexHtml = fs.readFileSync(indexHtmlPath, "utf8");
  const floatingHtml = fs.readFileSync(floatingHtmlPath, "utf8");

  for (const [label, content] of [
    ["variables.css", variablesCss],
    ["index.html", indexHtml],
    ["floating.html", floatingHtml],
  ]) {
    assert.equal(content.includes("cdn.jsdelivr.net"), false, `${label} must not reference cdn.jsdelivr.net`);
    assert.doesNotMatch(
      content,
      /@import\s+url\(["']?https?:\/\//i,
      `${label} must not import external stylesheets`
    );
    assert.doesNotMatch(
      content,
      /url\(["']?https?:\/\/[^)]+\.(?:woff2?|ttf|otf)/i,
      `${label} must not reference external font files`
    );
  }

  for (const [label, html] of [
    ["index.html", indexHtml],
    ["floating.html", floatingHtml],
  ]) {
    const cspMatch = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i);
    assert.ok(cspMatch, `${label} must define a Content-Security-Policy meta tag`);
    const csp = cspMatch[1];
    assert.match(csp, /style-src\s+'self'\s+'unsafe-inline'\s*;/, `${label} CSP style-src must stay local`);
    assert.match(csp, /font-src\s+'self'\s+data:\s*;/, `${label} CSP font-src must stay local`);
    assert.equal(/https?:\/\//i.test(csp), false, `${label} CSP must not allow external origins`);
  }
});
