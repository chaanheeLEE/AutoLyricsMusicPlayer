const test = require("node:test");
const assert = require("node:assert/strict");
const { LyricsViewer } = require("../src/renderer/modules/lyrics-viewer");

function createFakeClassList() {
  const set = new Set();
  return {
    add: (...names) => names.forEach((n) => set.add(n)),
    remove: (...names) => names.forEach((n) => set.delete(n)),
    toggle: (name, force) => {
      if (force === undefined) {
        if (set.has(name)) { set.delete(name); return false; }
        set.add(name); return true;
      }
      if (force) set.add(name); else set.delete(name);
      return Boolean(force);
    },
    contains: (name) => set.has(name)
  };
}

function createFakeEl(initial = {}) {
  const listeners = new Map();
  return {
    value: "",
    placeholder: "",
    textContent: "",
    innerHTML: "",
    disabled: false,
    selectionStart: null,
    style: { display: "", color: "" },
    dataset: {},
    classList: createFakeClassList(),
    addEventListener: (type, fn) => listeners.set(type, fn),
    dispatch: (type, ev = {}) => listeners.get(type)?.(ev),
    focus: () => {},
    blur: () => {},
    scrollIntoView: () => {},
    querySelector: () => null,
    querySelectorAll: () => [],
    ...initial
  };
}

function createViewerHarness(initialLyrics = null) {
  const elements = {
    "#lyricsList": createFakeEl(),
    "#syncOffsetBadge": createFakeEl(),
    "#resumeScrollBtn": createFakeEl(),
    "#editLyricsList": createFakeEl(),
    "#editLineCount": createFakeEl(),
    "#editSelectionBadge": createFakeEl(),
    "#editLineTextInput": createFakeEl(),
    "#editLineTimeInput": createFakeEl(),
    "#editSyncCurrentBtn": createFakeEl(),
    "#editLineDec5": createFakeEl(),
    "#editLineDec1": createFakeEl(),
    "#editLineInc1": createFakeEl(),
    "#editLineInc5": createFakeEl(),
    "#editAddLineBtn": createFakeEl(),
    "#editUndoBtn": createFakeEl(),
    "#editRedoBtn": createFakeEl(),
    "#editSplitLineBtn": createFakeEl(),
    "#editMergeLinesBtn": createFakeEl(),
    "#editDeleteLinesBtn": createFakeEl(),
    "#editIssueBar": createFakeEl(),
    "#editIssueIcon": createFakeEl(),
    "#editIssueText": createFakeEl(),
    "#editNextIssueBtn": createFakeEl(),
    "#editResolveIssueBtn": createFakeEl()
  };

  const state = {
    track: { cacheKey: "trk-edit-1", title: "Edit Song" },
    lyrics: initialLyrics || [
      { id: "l1", start: 1.0, end: 3.0, text: "hello world" },
      { id: "l2", start: 3.0, end: 5.0, text: "second line" },
      { id: "l3", start: 5.0, end: 8.0, text: "third line" }
    ],
    syncOffset: 0,
    editMode: true,
    activeLineId: null,
    trackEditRevisions: {}
  };

  const seeks = [];
  let changeCount = 0;
  let currentAudioTime = 4.2;

  const viewer = new LyricsViewer(
    state,
    {
      onSeek: (t) => seeks.push(t),
      onOffsetChange: () => { changeCount += 1; },
      onLyricTextChange: () => { changeCount += 1; },
      onGetCurrentTime: () => currentAudioTime,
      onEditDone: () => {}
    },
    {
      doc: { querySelector: (sel) => elements[sel] || null }
    }
  );
  viewer.renderEditView();

  return {
    state,
    elements,
    viewer,
    seeks,
    getChangeCount: () => changeCount,
    setAudioTime: (t) => { currentAudioTime = t; }
  };
}

test("LyricsViewer supports multi-select (Ctrl/Shift/SelectAll), disables single-line inputs, and shifts selected lines in batch", () => {
  const h = createViewerHarness();

  // Single select defaults to first line
  assert.deepEqual(Array.from(h.viewer.selectedEditLineIds), ["l1"]);
  assert.equal(h.elements["#editLineTextInput"].disabled, false);
  assert.equal(h.elements["#editSelectionBadge"].style.display, "none");

  // Ctrl-click adds l3
  h.viewer.selectEditLine("l3", false, { ctrlKey: true });
  assert.deepEqual(Array.from(h.viewer.selectedEditLineIds), ["l1", "l3"]);
  assert.equal(h.elements["#editLineTextInput"].disabled, true);
  assert.equal(h.elements["#editLineTimeInput"].disabled, true);
  assert.equal(h.elements["#editSyncCurrentBtn"].disabled, true);
  assert.equal(h.elements["#editSplitLineBtn"].disabled, true);
  assert.equal(h.elements["#editMergeLinesBtn"].disabled, false);
  assert.equal(h.elements["#editDeleteLinesBtn"].disabled, false);
  assert.equal(h.elements["#editSelectionBadge"].textContent, "2줄 선택됨");
  assert.equal(h.elements["#editLineCount"].textContent, "2/3줄 선택");

  // Batch shift moves only l1 and l3
  h.viewer.adjustSelectedLine(0.5);
  assert.equal(h.state.lyrics[0].start, 1.5);
  assert.equal(h.state.lyrics[1].start, 3.0);
  assert.equal(h.state.lyrics[2].start, 5.5);

  // Select all selects all 3 lines
  h.viewer.selectAllEditLines();
  assert.equal(h.viewer.selectedEditLineIds.size, 3);
  assert.equal(h.elements["#editSelectionBadge"].textContent, "3줄 선택됨");

  // Undo restores previous timestamps and selection
  assert.equal(h.viewer.undo(), true);
  assert.equal(h.state.lyrics[0].start, 1.0);
  assert.equal(h.state.lyrics[2].start, 5.0);
  assert.deepEqual(Array.from(h.viewer.selectedEditLineIds), ["l1", "l3"]);
});

test("LyricsViewer moveEditSelection navigates with W/S and extends range with Shift", () => {
  const h = createViewerHarness();

  h.viewer.moveEditSelection(1);
  assert.equal(h.viewer.selectedEditLineId, "l2");
  assert.deepEqual(Array.from(h.viewer.selectedEditLineIds), ["l2"]);
  assert.equal(h.seeks.at(-1), 3.0);

  h.viewer.moveEditSelection(1, { extend: true });
  assert.deepEqual(Array.from(h.viewer.selectedEditLineIds), ["l2", "l3"]);

  h.viewer.moveEditSelection(-1);
  assert.equal(h.viewer.selectedEditLineId, "l2");
  assert.deepEqual(Array.from(h.viewer.selectedEditLineIds), ["l2"]);
});

test("LyricsViewer supports add, split (with cursor offset), merge, delete, and Undo/Redo stack", () => {
  const h = createViewerHarness();

  // Add line after l1 -> average timestamp (1.0 + 3.0)/2 = 2.0
  const inserted = h.viewer.addEditLine();
  assert.equal(h.state.lyrics.length, 4);
  assert.equal(inserted.start, 2.0);
  assert.equal(h.viewer.selectedEditLineId, inserted.id);

  // Undo add
  assert.equal(h.viewer.undo(), true);
  assert.equal(h.state.lyrics.length, 3);
  // Redo add
  assert.equal(h.viewer.redo(), true);
  assert.equal(h.state.lyrics.length, 4);
  // Delete added line
  assert.equal(h.viewer.deleteSelectedLines(), true);
  assert.equal(h.state.lyrics.length, 3);

  // Split l1 at cursor offset 5 ("hello" | "world")
  h.viewer.selectEditLine("l1", false);
  h.elements["#editLineTextInput"].selectionStart = 5;
  assert.equal(h.viewer.splitSelectedLine(), true);
  assert.equal(h.state.lyrics.length, 4);
  assert.equal(h.state.lyrics[0].text, "hello");
  assert.equal(h.state.lyrics[1].text, "world");

  // Merge split lines back
  h.viewer.selectEditLine(h.state.lyrics[0].id, false);
  h.viewer.selectEditLine(h.state.lyrics[1].id, false, { ctrlKey: true });
  assert.equal(h.viewer.mergeSelectedLines(), true);
  assert.equal(h.state.lyrics.length, 3);
  assert.equal(h.state.lyrics[0].text, "hello world");

  // Typing session records only 1 undo snapshot per focus session
  const undoBeforeTyping = h.viewer.undoStack.length;
  h.elements["#editLineTextInput"].dispatch("focus");
  h.elements["#editLineTextInput"].value = "hello world!";
  h.elements["#editLineTextInput"].dispatch("input");
  h.elements["#editLineTextInput"].value = "hello world!!";
  h.elements["#editLineTextInput"].dispatch("input");
  assert.equal(h.viewer.undoStack.length, undoBeforeTyping + 1);
  assert.equal(h.viewer.undo(), true);
  assert.equal(h.state.lyrics[0].text, "hello world");

  // Re-entering edit mode clears undo/redo history
  h.viewer.toggleEditMode(false);
  assert.equal(h.viewer.undoStack.length, 0);
  assert.equal(h.viewer.redoStack.length, 0);
  assert.ok((h.state.trackEditRevisions["trk-edit-1"] || 0) > 0);
});

test("LyricsViewer can add a line into empty lyrics and delete all lines safely", () => {
  const h = createViewerHarness([]);
  h.setAudioTime(12.5);
  assert.equal(h.elements["#editAddLineBtn"].disabled, false);

  const first = h.viewer.addEditLine();
  assert.equal(first.start, 12.5);
  assert.equal(h.state.lyrics.length, 1);

  assert.equal(h.viewer.deleteSelectedLines(), true);
  assert.equal(h.state.lyrics.length, 0);
  assert.equal(h.viewer.selectedEditLineIds.size, 0);

  assert.equal(h.viewer.undo(), true);
  assert.equal(h.state.lyrics.length, 1);
});

test("LyricsViewer highlights forced-align issues, jumps between them, resolves on edit or confirm, and restores on undo", () => {
  const h = createViewerHarness([
    { id: "ok1", start: 1.0, end: 3.0, text: "Healthy", confidence: 0.9 },
    { id: "err1", start: 5.0, end: 7.0, text: "Zero line", confidence: 0 },
    { id: "err2", start: 9.0, end: 11.0, text: "Low line", confidence: 0.1 }
  ]);
  h.state.lyricsSource = "forced_align";
  h.state.syncReviewed = false;
  h.viewer.renderEditView();

  // Issue bar visible with 2 unresolved issues (icon buttons stay visible, resolve disabled until issue selected)
  assert.equal(h.elements["#editIssueBar"].style.display, "");
  assert.equal(h.elements["#editIssueBar"].classList.contains("resolved"), false);
  assert.equal(h.elements["#editIssueText"].textContent, "2줄 남음");
  assert.match(h.elements["#editIssueIcon"].innerHTML, /<svg/);
  assert.equal(h.elements["#editResolveIssueBtn"].style.display, "");
  assert.equal(h.elements["#editResolveIssueBtn"].disabled, true);
  assert.equal(h.elements["#editNextIssueBtn"].style.display, "");
  assert.equal(h.state.lastAlignmentQuality?.isLowConfidence, true);
  assert.match(h.elements["#editLyricsList"].innerHTML, /has-issue/);
  assert.match(h.elements["#editLyricsList"].innerHTML, /aria-label="미정렬">!</);
  assert.match(h.elements["#editLyricsList"].innerHTML, /edit-line-issue-badge low/);
  assert.doesNotMatch(h.elements["#editLyricsList"].innerHTML, />미정렬</);
  assert.doesNotMatch(h.elements["#editLyricsList"].innerHTML, />저신뢰</);

  // Jump to first unresolved issue (err1)
  assert.equal(h.viewer.jumpToNextIssueLine(), true);
  assert.equal(h.viewer.selectedEditLineId, "err1");
  assert.equal(h.elements["#editResolveIssueBtn"].disabled, false);

  // Confirming err1 resolves err1 and auto-jumps to remaining unresolved issue (err2)
  assert.equal(h.viewer.markSelectedIssuesResolved(), true);
  assert.equal(h.state.lyrics[1].syncResolved, true);
  assert.equal(h.viewer.selectedEditLineId, "err2");
  assert.equal(h.elements["#editIssueText"].textContent, "1줄 남음 · 1줄 완료");
  assert.equal(h.elements["#editResolveIssueBtn"].disabled, false);
  assert.equal(h.state.lastAlignmentQuality?.isLowConfidence, true);
  assert.match(h.elements["#editLyricsList"].innerHTML, /edit-line-issue-badge resolved/);

  // Confirming err2 resolves all issues -> resolved banner, icon buttons hidden & quality cleared
  assert.equal(h.viewer.markSelectedIssuesResolved(), true);
  assert.equal(h.state.lyrics[2].syncResolved, true);
  assert.equal(h.elements["#editIssueBar"].classList.contains("resolved"), true);
  assert.equal(h.elements["#editIssueText"].textContent, "모두 확인됨 · 저장 시 Y로 반영");
  assert.equal(h.elements["#editNextIssueBtn"].style.display, "none");
  assert.equal(h.elements["#editResolveIssueBtn"].style.display, "none");
  assert.equal(h.state.lastAlignmentQuality, null);

  // Undo reverts err2 back to unresolved
  assert.equal(h.viewer.undo(), true);
  assert.equal(h.state.lyrics[2].syncResolved, undefined);
  assert.equal(h.elements["#editIssueBar"].classList.contains("resolved"), false);
  assert.equal(h.elements["#editIssueText"].textContent, "1줄 남음 · 1줄 완료");
  assert.equal(h.state.lastAlignmentQuality?.isLowConfidence, true);
});

test("LyricsViewer hides issue bar when deleting all lines and commits pending inputs on toggleEditMode(false)", () => {
  const h = createViewerHarness([
    { id: "err1", start: 5.0, end: 7.0, text: "Zero line", confidence: 0 },
    { id: "ok1", start: 2.0, end: 4.0, text: "Healthy", confidence: 0.9 }
  ]);
  h.state.lyricsSource = "forced_align";
  h.state.syncReviewed = false;
  h.viewer.renderEditView();

  // Issue bar is shown initially
  assert.equal(h.elements["#editIssueBar"].style.display, "");

  // Delete all lines -> issue bar hides and resolve button is disabled
  h.viewer.selectAllEditLines();
  assert.equal(h.viewer.deleteSelectedLines(), true);
  assert.equal(h.state.lyrics.length, 0);
  assert.equal(h.elements["#editIssueBar"].style.display, "none");
  assert.equal(h.elements["#editResolveIssueBtn"].disabled, true);

  // Restore via undo, edit time input without blurring, then toggleEditMode(false)
  assert.equal(h.viewer.undo(), true);
  h.viewer.selectEditLine("err1", false);
  h.elements["#editLineTimeInput"].value = "00:01.00";
  h.viewer.toggleEditMode(false);
  // Committed start 1.0 should be sorted before ok1 (2.0)
  assert.equal(h.state.lyrics[0].id, "err1");
  assert.equal(h.state.lyrics[0].start, 1.0);
  assert.equal(h.state.lyrics[0].syncResolved, true);
});

test("LyricsViewer preserves fractional timestamps on unedited exit and supports includeCurrent jump", () => {
  const h = createViewerHarness([
    { id: "first_err", start: 12.34, end: 14.0, text: "First zero", confidence: 0 },
    { id: "later_err", start: 20.0, end: 22.0, text: "Later zero", confidence: 0 }
  ]);
  h.state.lyricsSource = "forced_align";
  h.state.syncReviewed = false;
  h.viewer.renderEditView();

  // Displayed value is rounded ("0:12.3"), but exiting without edits preserves 12.34 & unresolved state
  assert.equal(h.elements["#editLineTimeInput"].value, "0:12.3");
  h.viewer.toggleEditMode(false);
  assert.equal(h.state.lyrics[0].start, 12.34);
  assert.equal(h.state.lyrics[0].syncResolved, undefined);

  // Re-entering edit mode selects first_err; includeCurrent keeps first_err, default moves to later_err
  h.viewer.toggleEditMode(true);
  assert.equal(h.viewer.selectedEditLineId, "first_err");
  assert.equal(h.viewer.jumpToNextIssueLine({ includeCurrent: true }), true);
  assert.equal(h.viewer.selectedEditLineId, "first_err");
  assert.equal(h.viewer.jumpToNextIssueLine(), true);
  assert.equal(h.viewer.selectedEditLineId, "later_err");
});
