const test = require("node:test");
const assert = require("node:assert/strict");
const {
  PlainLyricsModal,
  stripLrcTimestampsToPlainLines
} = require("../src/renderer/modules/plain-lyrics-modal");

function createFakeEl(initial = {}) {
  return {
    value: "",
    textContent: "",
    disabled: false,
    checked: false,
    ...initial,
    addEventListener: () => {},
    focus: () => {}
  };
}

function createModalHarness(track = { cacheKey: "trk-1", title: "Test Song", path: "/test.mp3" }) {
  let modalOpened = false;
  let modalClosed = false;
  const elements = {
    "#plainLyricsModal": {
      showModal: () => { modalOpened = true; },
      close: () => { modalClosed = true; },
      addEventListener: () => {}
    },
    "#plainLyricsSourceHint": createFakeEl(),
    "#plainLyricsTextarea": createFakeEl(),
    "#plainLyricsLineCount": createFakeEl(),
    "#plainLyricsAlsoEmbed": createFakeEl({ checked: false }),
    "#closePlainLyricsBtn": createFakeEl(),
    "#savePlainLyricsOnlyBtn": createFakeEl(),
    "#saveAndAlignPlainLyricsBtn": createFakeEl(),
    "#mainPlainLyricsButton": createFakeEl(),
    "#editPlainLyricsButton": createFakeEl()
  };

  const state = {
    track,
    lyrics: [],
    lyricsSource: null,
    syncOffset: 0,
    isTranscribing: false,
    embeddedLyricsLines: ["Existing 1", "Existing 2"],
    plainLyricsSource: "lrclib_cached",
    lastAlignmentQuality: { isLowConfidence: true },
    lrclibMissedTrackKey: "trk-1"
  };

  const persisted = [];
  const embedCalls = [];
  const forcedAlignCalls = [];
  const alerts = [];
  const statuses = [];
  let embedHighlighted = false;

  const modal = new PlainLyricsModal(
    state,
    {
      persistLyricsImmediately: async (payload) => persisted.push(payload),
      runForcedAlignment: async (trackKey) => forcedAlignCalls.push(trackKey),
      setTrackStatusText: (msg) => statuses.push(msg),
      onEmbeddedSuccess: () => { embedHighlighted = true; }
    },
    {
      doc: { querySelector: (sel) => elements[sel] || null },
      api: {
        embedLyricsToFile: async (payload) => {
          embedCalls.push(payload);
          return { ok: true };
        }
      },
      alertFn: (msg) => alerts.push(msg)
    }
  );

  return {
    state,
    elements,
    modal,
    persisted,
    embedCalls,
    forcedAlignCalls,
    alerts,
    statuses,
    wasOpened: () => modalOpened,
    wasClosed: () => modalClosed,
    wasEmbedHighlighted: () => embedHighlighted
  };
}

test("stripLrcTimestampsToPlainLines strips LRC timestamps and filters empty lines", () => {
  const input = "[00:12.34]First line\r\n\r\n[01:05.500][01:06.00]  Second line \n   \nThird plain line";
  assert.deepEqual(stripLrcTimestampsToPlainLines(input), [
    "First line",
    "Second line",
    "Third plain line"
  ]);
});

test("PlainLyricsModal.open pre-fills existing plain lyrics and always keeps embed checkbox unchecked", () => {
  const h = createModalHarness();
  h.elements["#plainLyricsAlsoEmbed"].checked = true;

  h.modal.open();

  assert.equal(h.wasOpened(), true);
  assert.equal(h.elements["#plainLyricsTextarea"].value, "Existing 1\nExisting 2");
  assert.equal(h.elements["#plainLyricsAlsoEmbed"].checked, false);
  assert.equal(h.elements["#plainLyricsLineCount"].textContent, "유효 가사 2줄");
  assert.match(h.elements["#plainLyricsSourceHint"].textContent, /온라인 공식 가사 \(2줄\)/);
});

test("PlainLyricsModal.handleSave saves user_plain to app cache without modifying audio tags by default", async () => {
  const h = createModalHarness();
  h.elements["#plainLyricsTextarea"].value = "[00:05.00] Alpha\nBeta\nGamma";
  h.elements["#plainLyricsAlsoEmbed"].checked = false;

  const ok = await h.modal.handleSave({ runForcedAlign: false });

  assert.equal(ok, true);
  assert.equal(h.wasClosed(), true);
  assert.equal(h.embedCalls.length, 0);
  assert.deepEqual(h.state.embeddedLyricsLines, ["Alpha", "Beta", "Gamma"]);
  assert.equal(h.state.plainLyricsSource, "user_plain");
  assert.equal(h.state.lyricsSource, "user_plain");
  assert.equal(h.state.lastAlignmentQuality, null);
  assert.equal(h.state.lrclibMissedTrackKey, null);
  assert.equal(h.persisted.length, 1);
  assert.equal(h.persisted[0].plainLyricsSource, "user_plain");
  assert.equal(h.persisted[0].metadata.source, "user_plain");
  assert.equal(h.forcedAlignCalls.length, 0);
  assert.match(h.statuses[0], /3줄 저장 완료/);
});

test("PlainLyricsModal.handleSave embeds to audio when opted in and triggers immediate forced alignment", async () => {
  const h = createModalHarness();
  h.elements["#plainLyricsTextarea"].value = "Line A\nLine B";
  h.elements["#plainLyricsAlsoEmbed"].checked = true;

  const ok = await h.modal.handleSave({ runForcedAlign: true });

  assert.equal(ok, true);
  assert.equal(h.embedCalls.length, 1);
  assert.equal(h.wasEmbedHighlighted(), true);
  assert.equal(h.state.plainLyricsSource, "embedded_plain");
  assert.equal(h.persisted[0].plainLyricsSource, "embedded_plain");
  assert.deepEqual(h.forcedAlignCalls, ["trk-1"]);
});

test("PlainLyricsModal.handleSave aborts cleanly if track switches while embedding is in-flight", async () => {
  let resolveEmbed;
  const h = createModalHarness({ cacheKey: "trk-a", title: "Track A", path: "/a.mp3" });
  h.modal.api.embedLyricsToFile = () => new Promise((resolve) => {
    resolveEmbed = resolve;
  });
  h.elements["#plainLyricsTextarea"].value = "Alpha\nBeta";
  h.elements["#plainLyricsAlsoEmbed"].checked = true;

  const savePromise = h.modal.handleSave({ runForcedAlign: true });
  h.state.track = { cacheKey: "trk-b", title: "Track B", path: "/b.mp3" };
  h.state.embeddedLyricsLines = ["Track B existing"];
  h.state.plainLyricsSource = "txt_plain";
  resolveEmbed({ ok: true });

  const ok = await savePromise;
  assert.equal(ok, false);
  assert.equal(h.wasEmbedHighlighted(), false);
  assert.deepEqual(h.state.embeddedLyricsLines, ["Track B existing"]);
  assert.equal(h.state.plainLyricsSource, "txt_plain");
  assert.equal(h.persisted.length, 0);
  assert.equal(h.forcedAlignCalls.length, 0);
});

test("PlainLyricsModal.handleSave preserves existing synced lyrics and quality state when runForcedAlign is true", async () => {
  const h = createModalHarness({ cacheKey: "trk-keep", title: "Keep Song", path: "/k.mp3" });
  const existingSynced = [{ id: "l1", start: 5.0, end: 8.0, text: "Synced 1" }];
  const existingQuality = { isLowConfidence: true, reason: "unaligned_tail" };
  h.state.lyrics = existingSynced;
  h.state.lyricsSource = "forced_align";
  h.state.lastAlignmentQuality = existingQuality;
  h.state.syncReviewed = false;
  h.state.alignmentNoticeDismissedTrackKey = "trk-keep";
  h.elements["#plainLyricsTextarea"].value = "Updated 1\nUpdated 2";
  h.elements["#plainLyricsAlsoEmbed"].checked = false;

  const ok = await h.modal.handleSave({ runForcedAlign: true });
  assert.equal(ok, true);
  assert.deepEqual(h.state.lyrics, existingSynced);
  assert.deepEqual(h.state.lastAlignmentQuality, existingQuality);
  assert.equal(h.state.syncReviewed, false);
  assert.equal(h.state.alignmentNoticeDismissedTrackKey, "trk-keep");
  assert.deepEqual(h.persisted[0].lyrics, existingSynced);
  assert.deepEqual(h.persisted[0].embeddedPlainLyrics, ["Updated 1", "Updated 2"]);
  assert.deepEqual(h.forcedAlignCalls, ["trk-keep"]);
});
