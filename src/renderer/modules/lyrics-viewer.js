(function attachLyricsViewer(root) {
  const defaultLyricsCore =
    (root && root.lyricsCore) ||
    (typeof require === "function" ? require("../../shared/lyrics-core") : null);

  const ICON_ISSUE_WARN = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`;
  const ICON_ISSUE_CHECK = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>`;

  class LyricsViewer {
    constructor(state, callbacks = {}, deps = {}) {
      this.state = state;
      this.callbacks = callbacks; // { onSeek, onOffsetChange, onLyricTextChange, onToggleEditView, onGetCurrentTime, onEditDone }
      this.doc = deps.doc || (typeof document !== "undefined" ? document : null);
      this.lyricsCore = deps.lyricsCore || defaultLyricsCore;
      this.api = deps.api || (root && root.lyricsPlayer) || null;

      this.lyricsList = this._q("#lyricsList");
      this.syncOffsetBadge = this._q("#syncOffsetBadge");
      this.resumeScrollBtn = this._q("#resumeScrollBtn");

      // 전용 가사 편집 화면 요소들
      this.editLyricsList = this._q("#editLyricsList");
      this.editLineCount = this._q("#editLineCount");
      this.editSelectionBadge = this._q("#editSelectionBadge");
      this.editLineTextInput = this._q("#editLineTextInput");
      this.editLineTimeInput = this._q("#editLineTimeInput");
      this.editSyncCurrentBtn = this._q("#editSyncCurrentBtn");
      this.editLineDec5 = this._q("#editLineDec5");
      this.editLineDec1 = this._q("#editLineDec1");
      this.editLineInc1 = this._q("#editLineInc1");
      this.editLineInc5 = this._q("#editLineInc5");
      this.editAddLineBtn = this._q("#editAddLineBtn");
      this.editUndoBtn = this._q("#editUndoBtn");
      this.editRedoBtn = this._q("#editRedoBtn");
      this.editSplitLineBtn = this._q("#editSplitLineBtn");
      this.editMergeLinesBtn = this._q("#editMergeLinesBtn");
      this.editDeleteLinesBtn = this._q("#editDeleteLinesBtn");
      this.editIssueBar = this._q("#editIssueBar");
      this.editIssueIcon = this._q("#editIssueIcon");
      this.editIssueText = this._q("#editIssueText");
      this.editNextIssueBtn = this._q("#editNextIssueBtn");
      this.editResolveIssueBtn = this._q("#editResolveIssueBtn");

      // 다중 선택 및 실행 취소/다시 실행 상태
      this.selectedEditLineIds = new Set();
      this.selectedEditLineId = null;
      this.selectionAnchorId = null;
      this.undoStack = [];
      this.redoStack = [];
      this.MAX_UNDO_STEPS = 50;
      this._textSessionCaptured = false;
      this._textPreEditSnapshot = null;
      this._displayedTimeValue = null;
      this._hadLyricsOnEditEnter = false;

      this.isUserScrolling = false;
      this.scrollTimeout = null;

      this._initEvents();
    }

    _q(selector) {
      return this.doc?.querySelector ? this.doc.querySelector(selector) : null;
    }

    _initEvents() {
      if (this.resumeScrollBtn) {
        this.resumeScrollBtn.addEventListener("click", () => this.resumeAutoScroll());
      }

      // 수동 스크롤 감지 (마우스 휠, 터치)
      if (this.lyricsList) {
        this.lyricsList.addEventListener("wheel", () => this.handleUserScroll(), { passive: true });
        this.lyricsList.addEventListener("touchmove", () => this.handleUserScroll(), { passive: true });

        // 감상 뷰 가사 줄 클릭 시 해당 시점으로 이동
        this.lyricsList.addEventListener("click", (event) => {
          const seekButton = event.target?.closest?.(".lyric-seek");
          if (!seekButton) return;

          const start = Number(seekButton.dataset.start);
          this.callbacks.onSeek?.(Math.max(start - this.state.syncOffset, 0));
        });
      }

      // --- 가사 편집 뷰 전용 이벤트 바인딩 ---
      if (this.editLyricsList) {
        this.editLyricsList.addEventListener("click", (event) => {
          const item = event.target?.closest?.(".edit-line-item");
          if (!item) return;
          const lineId = item.dataset.lineId;
          const hasModifier = Boolean(event.ctrlKey || event.metaKey || event.shiftKey);
          this.selectEditLine(lineId, !hasModifier, {
            ctrlKey: Boolean(event.ctrlKey || event.metaKey),
            shiftKey: Boolean(event.shiftKey)
          });
        });
      }

      if (this.editLineTextInput) {
        this.editLineTextInput.addEventListener("focus", () => {
          this._textPreEditSnapshot = this._captureSnapshot();
          this._textSessionCaptured = false;
        });

        this.editLineTextInput.addEventListener("blur", () => {
          this._textSessionCaptured = false;
          this._textPreEditSnapshot = null;
        });

        this.editLineTextInput.addEventListener("input", () => {
          if (this.selectedEditLineIds.size !== 1) return;
          const line = this.getSelectedEditLine();
          if (!line) return;
          if (!this._textSessionCaptured) {
            this._pushUndoSnapshot(this._textPreEditSnapshot);
            this._textSessionCaptured = true;
          }
          line.text = this.editLineTextInput.value;
          const row = this.editLyricsList?.querySelector?.(`.edit-line-item[data-line-id="${this._escapeSelectorValue(line.id)}"]`);
          if (row) {
            const textEl = row.querySelector(".edit-line-text");
            if (textEl) textEl.textContent = line.text;
          }
          this._syncEditOpsButtonsState();
          this._bumpTrackEditRevision();
          this.callbacks.onLyricTextChange?.();
        });
      }

      if (this.editLineTimeInput) {
        const applyTimeInput = () => {
          if (this.selectedEditLineIds.size !== 1) return;
          const line = this.getSelectedEditLine();
          if (!line) return;
          const rawTimeInput = String(this.editLineTimeInput.value ?? "").trim();
          if (this._displayedTimeValue !== null && rawTimeInput === this._displayedTimeValue) {
            return;
          }
          const nextVal = this.lyricsCore.parseTimeString(rawTimeInput);
          if (!isNaN(nextVal)) {
            const nextStart = this.lyricsCore.adjustTimestamp(nextVal, 0);
            if (nextStart !== line.start) {
              this._pushUndoSnapshot();
              line.start = nextStart;
              const resolvedIssue = this._markLineResolvedIfLowConfidence(line);
              if (resolvedIssue) {
                this.renderEditView();
              } else {
                this.updateSelectedLineUI(line);
              }
              this._bumpTrackEditRevision();
              this.callbacks.onLyricTextChange?.();
              return;
            }
          }
          this.updateSelectedLineUI(line);
        };

        this.editLineTimeInput.addEventListener("change", applyTimeInput);
        this.editLineTimeInput.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            applyTimeInput();
            this.editLineTimeInput.blur?.();
          }
        });
      }

      if (this.editSyncCurrentBtn) {
        this.editSyncCurrentBtn.addEventListener("click", () => this.syncSelectedLineWithAudio());
      }

      if (this.editLineDec5) this.editLineDec5.addEventListener("click", () => this.adjustSelectedLine(-0.5));
      if (this.editLineDec1) this.editLineDec1.addEventListener("click", () => this.adjustSelectedLine(-0.1));
      if (this.editLineInc1) this.editLineInc1.addEventListener("click", () => this.adjustSelectedLine(0.1));
      if (this.editLineInc5) this.editLineInc5.addEventListener("click", () => this.adjustSelectedLine(0.5));

      if (this.editAddLineBtn) this.editAddLineBtn.addEventListener("click", () => this.addEditLine());
      if (this.editUndoBtn) this.editUndoBtn.addEventListener("click", () => this.undo());
      if (this.editRedoBtn) this.editRedoBtn.addEventListener("click", () => this.redo());
      if (this.editSplitLineBtn) this.editSplitLineBtn.addEventListener("click", () => this.splitSelectedLine());
      if (this.editMergeLinesBtn) this.editMergeLinesBtn.addEventListener("click", () => this.mergeSelectedLines());
      if (this.editDeleteLinesBtn) this.editDeleteLinesBtn.addEventListener("click", () => this.deleteSelectedLines());
      if (this.editNextIssueBtn) this.editNextIssueBtn.addEventListener("click", () => this.jumpToNextIssueLine());
      if (this.editResolveIssueBtn) this.editResolveIssueBtn.addEventListener("click", () => this.markSelectedIssuesResolved());
    }

    _escapeSelectorValue(val) {
      const str = String(val ?? "");
      if (typeof window !== "undefined" && window.CSS && typeof window.CSS.escape === "function") {
        return window.CSS.escape(str);
      }
      return str.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    }

    render() {
      if (!this.lyricsList) return;
      clearTimeout(this.scrollTimeout);
      this.isUserScrolling = false;
      if (this.resumeScrollBtn) {
        this.resumeScrollBtn.classList.remove("visible");
      }

      if (this.state.lyrics.length === 0) {
        this.lyricsList.className = "lyrics-list empty";
        if (this.state.embeddedLyricsLines && this.state.embeddedLyricsLines.length > 0) {
          const plainOriginLabel = this.lyricsCore?.resolvePlainLyricsSourceLabel
            ? this.lyricsCore.resolvePlainLyricsSourceLabel(this.state.plainLyricsSource)
            : "가사 텍스트";
          this.lyricsList.innerHTML = `
            <div class="empty-state">
              <h3>${this.lyricsCore.escapeHtml(plainOriginLabel)} 감지됨 (${this.state.embeddedLyricsLines.length}줄)</h3>
              <p>'가사 싱크 맞추기' 버튼을 누르면 이 가사에 맞춰<br>바로 싱크를 생성합니다.</p>
            </div>
          `;
        } else {
          this.lyricsList.innerHTML = `
            <div class="empty-state">
              <h3>아직 가사가 없습니다</h3>
              <p>곡을 열고 '가사 자동 생성'을 누르거나<br>'가사 입력'으로 텍스트를 붙여넣어 싱크를 생성하세요.</p>
            </div>
          `;
        }
        if (this.state.editMode) {
          this.renderEditView();
        }
        return;
      }

      this.state.activeLineId = null;

      this.lyricsList.className = "lyrics-list";
      this.lyricsList.innerHTML = this.state.lyrics
        .map((line) => {
          const timeStr = this.lyricsCore.formatClock(line.start);
          const safeId = this.lyricsCore.escapeHtml(String(line.id ?? ""));
          const safeStart = this.lyricsCore.clampTime(Number(line.start));
          return `
            <div class="lyric-line" data-line-id="${safeId}">
              <div class="lyric-seek-wrap">
                <span class="lyric-timestamp">${timeStr}</span>
                <button class="lyric-seek" type="button" data-start="${safeStart}">
                  <strong>${this.lyricsCore.escapeHtml(line.text)}</strong>
                </button>
              </div>
            </div>
          `;
        })
        .join("");

      if (this.state.editMode) {
        this.renderEditView();
      }
    }

    handleUserScroll() {
      if (this.state.editMode || !this.state.lyrics || !this.state.lyrics.length) return;
      this.isUserScrolling = true;
      if (this.resumeScrollBtn) {
        this.resumeScrollBtn.classList.add("visible");
      }
      clearTimeout(this.scrollTimeout);
      this.scrollTimeout = setTimeout(() => {
        this.resumeAutoScroll();
      }, 4500);
    }

    resumeAutoScroll() {
      this.isUserScrolling = false;
      if (this.resumeScrollBtn) {
        this.resumeScrollBtn.classList.remove("visible");
      }
      clearTimeout(this.scrollTimeout);
      this.scrollToActiveLine(true);
    }

    scrollToActiveLine(smooth = false) {
      if (!this.state.activeLineId || !this.lyricsList) return;
      const activeRow = this.lyricsList.querySelector?.(`.lyric-line[data-line-id="${this._escapeSelectorValue(this.state.activeLineId)}"]`);
      if (!activeRow) return;

      const container = this.lyricsList;
      const containerRect = container.getBoundingClientRect();
      const activeRect = activeRow.getBoundingClientRect();
      const relativeTop = activeRect.top - containerRect.top;
      const targetTop = container.scrollTop + relativeTop - (container.clientHeight / 2) + (activeRow.offsetHeight / 2);

      container.scrollTo({
        top: targetTop,
        behavior: smooth ? "smooth" : "instant"
      });
    }

    updateActive(currentTime, isPlaying) {
      const activeIndex = this.lyricsCore.getActiveLineIndex(this.state.lyrics, currentTime, this.state.syncOffset);
      const activeLine = this.state.lyrics[activeIndex] || null;
      const activeLineId = activeLine ? activeLine.id : null;

      if (this.lyricsList && activeLineId !== this.state.activeLineId) {
        const prevActiveLineId = this.state.activeLineId;
        this.state.activeLineId = activeLineId;

        if (prevActiveLineId) {
          const prevRow = this.lyricsList.querySelector?.(`.lyric-line[data-line-id="${this._escapeSelectorValue(prevActiveLineId)}"]`);
          if (prevRow) prevRow.classList.remove("active");
        }

        if (activeLineId) {
          const activeRow = this.lyricsList.querySelector?.(`.lyric-line[data-line-id="${this._escapeSelectorValue(activeLineId)}"]`);
          if (activeRow) {
            activeRow.classList.add("active");
            if (!this.state.editMode && !this.isUserScrolling) {
              this.scrollToActiveLine(false);
            }
          }
        }
      } else {
        this.state.activeLineId = activeLineId;
      }

      const api = this.api || (root && root.lyricsPlayer) || null;
      api?.updateFloatingLine?.({
        previous: this.state.lyrics[activeIndex - 1]?.text || "",
        current: activeLine?.text || "No lyric line",
        next: this.state.lyrics[activeIndex + 1]?.text || "",
        isPlaying
      });
    }

    _bumpTrackEditRevision() {
      const key = this.state.track?.cacheKey;
      if (!key) return;
      if (!this.state.trackEditRevisions || typeof this.state.trackEditRevisions !== "object") {
        this.state.trackEditRevisions = {};
      }
      this.state.trackEditRevisions[key] = (this.state.trackEditRevisions[key] || 0) + 1;
    }

    setOffset(offset, { silent = false } = {}) {
      this.state.syncOffset = Number(Number(offset).toFixed(1));
      if (this.syncOffsetBadge) {
        this.syncOffsetBadge.textContent = `Offset ${this.state.syncOffset >= 0 ? "+" : ""}${this.state.syncOffset.toFixed(1)}s`;
        this.syncOffsetBadge.style.color = this.state.syncOffset === 0 ? "var(--muted)" : "var(--warning)";
      }

      if (!silent) {
        this._bumpTrackEditRevision();
        this.callbacks.onOffsetChange?.();
      }
    }

    clearEditHistory() {
      this.undoStack = [];
      this.redoStack = [];
      this._textSessionCaptured = false;
      this._textPreEditSnapshot = null;
      this._updateUndoRedoButtons();
    }

    _captureSnapshot() {
      return {
        lyrics: Array.isArray(this.state.lyrics)
          ? this.state.lyrics.map((line) => ({ ...line }))
          : [],
        selectedIds: Array.from(this.selectedEditLineIds),
        primaryId: this.selectedEditLineId,
        anchorId: this.selectionAnchorId
      };
    }

    _pushUndoSnapshot(preSnapshot = null) {
      const snap = preSnapshot || this._captureSnapshot();
      this.undoStack.push(snap);
      if (this.undoStack.length > this.MAX_UNDO_STEPS) {
        this.undoStack.shift();
      }
      this.redoStack = [];
      this._updateUndoRedoButtons();
    }

    _restoreSnapshot(snap) {
      if (!snap) return;
      this.state.lyrics = snap.lyrics.map((line) => ({ ...line }));
      const validSet = new Set(this.state.lyrics.map((line) => line.id));
      const restoredIds = (snap.selectedIds || []).filter((id) => validSet.has(id));
      this.selectedEditLineIds = new Set(restoredIds);
      this.selectedEditLineId = snap.primaryId && validSet.has(snap.primaryId)
        ? snap.primaryId
        : (restoredIds[0] || null);
      this.selectionAnchorId = snap.anchorId && validSet.has(snap.anchorId)
        ? snap.anchorId
        : this.selectedEditLineId;
      this._textSessionCaptured = false;
      this._textPreEditSnapshot = null;
      this.renderEditView();
      this._updateUndoRedoButtons();
      this._bumpTrackEditRevision();
      this.callbacks.onLyricTextChange?.();
    }

    _updateUndoRedoButtons() {
      if (this.editUndoBtn) {
        this.editUndoBtn.disabled = this.undoStack.length === 0;
      }
      if (this.editRedoBtn) {
        this.editRedoBtn.disabled = this.redoStack.length === 0;
      }
    }

    undo() {
      if (this.undoStack.length === 0) return false;
      this.redoStack.push(this._captureSnapshot());
      if (this.redoStack.length > this.MAX_UNDO_STEPS) {
        this.redoStack.shift();
      }
      const prev = this.undoStack.pop();
      this._restoreSnapshot(prev);
      return true;
    }

    redo() {
      if (this.redoStack.length === 0) return false;
      this.undoStack.push(this._captureSnapshot());
      if (this.undoStack.length > this.MAX_UNDO_STEPS) {
        this.undoStack.shift();
      }
      const next = this.redoStack.pop();
      this._restoreSnapshot(next);
      return true;
    }

    toggleEditMode(forceState = null) {
      const wasEditMode = this.state.editMode;
      const nextEditMode = typeof forceState === "boolean" ? forceState : !this.state.editMode;

      if (wasEditMode && !nextEditMode) {
        this.commitActiveEditInputs();
      }

      this.state.editMode = nextEditMode;

      let hadLyricsOnEnter = false;
      if (!wasEditMode && this.state.editMode) {
        this._hadLyricsOnEditEnter = Array.isArray(this.state.lyrics) && this.state.lyrics.length > 0;
        this.clearEditHistory();
      }

      if (wasEditMode && !this.state.editMode) {
        hadLyricsOnEnter = this._hadLyricsOnEditEnter;
        this._hadLyricsOnEditEnter = false;
        // 편집 완료(Done 클릭) 시점에만 타임스탬프 순서대로 가사를 한 번에 정렬
        this.state.lyrics.sort((a, b) => a.start - b.start);
        this.resetEditSelection();
      }

      if (this.state.editMode) {
        this.renderEditView();
      } else {
        this.render();
      }

      if (this.callbacks.onToggleEditView) {
        this.callbacks.onToggleEditView(this.state.editMode);
      }

      if (wasEditMode && !this.state.editMode) {
        this._bumpTrackEditRevision();
        if (this.callbacks.onEditDone) {
          this.callbacks.onEditDone({ hadLyricsOnEnter });
        } else {
          this.callbacks.onLyricTextChange?.();
        }
      }
    }

    getSelectedEditLine() {
      if (!this.selectedEditLineId) return null;
      return this.state.lyrics.find((l) => l.id === this.selectedEditLineId) || null;
    }

    resetEditSelection() {
      this.selectedEditLineIds = new Set();
      this.selectedEditLineId = null;
      this.selectionAnchorId = null;
      this.clearEditHistory();
    }

    commitActiveEditInputs() {
      if (!this.state.editMode || this.selectedEditLineIds.size !== 1) return;
      const line = this.getSelectedEditLine();
      if (!line) return;
      let changed = false;
      if (this.editLineTextInput && !this.editLineTextInput.disabled && line.text !== this.editLineTextInput.value) {
        line.text = this.editLineTextInput.value;
        changed = true;
      }
      if (this.editLineTimeInput && !this.editLineTimeInput.disabled) {
        const rawTimeInput = String(this.editLineTimeInput.value ?? "").trim();
        if (this._displayedTimeValue === null || rawTimeInput !== this._displayedTimeValue) {
          const parsedTime = this.lyricsCore.parseTimeString(rawTimeInput);
          if (!isNaN(parsedTime)) {
            const nextStart = this.lyricsCore.adjustTimestamp(parsedTime, 0);
            if (nextStart !== line.start) {
              line.start = nextStart;
              this._markLineResolvedIfLowConfidence(line);
              changed = true;
            }
          }
        }
      }
      if (changed) {
        this._bumpTrackEditRevision();
        this.callbacks.onLyricTextChange?.();
      }
    }

    selectEditLine(lineId, seekAudio = true, { ctrlKey = false, shiftKey = false } = {}) {
      const next = this.lyricsCore.computeNextSelectionRange(
        this.state.lyrics,
        this.selectedEditLineIds,
        this.selectionAnchorId,
        lineId,
        { ctrlKey, shiftKey }
      );
      this.selectedEditLineIds = new Set(next.selectedIds);
      this.selectedEditLineId = next.primaryId;
      this.selectionAnchorId = next.anchorId;
      this._textSessionCaptured = false;
      this._textPreEditSnapshot = null;

      this._applySelectionHighlights();
      this._syncEditSelectionUI();
      this._syncAlignmentIssueUI();

      if (seekAudio && this.selectedEditLineIds.size === 1 && this.callbacks.onSeek) {
        const line = this.getSelectedEditLine();
        if (line) {
          this.callbacks.onSeek(Math.max(line.start - this.state.syncOffset, 0));
        }
      }
    }

    selectAllEditLines() {
      const allIds = (this.state.lyrics || []).map((line) => line.id).filter(Boolean);
      if (allIds.length === 0) return;
      this.selectedEditLineIds = new Set(allIds);
      if (!this.selectedEditLineId || !this.selectedEditLineIds.has(this.selectedEditLineId)) {
        this.selectedEditLineId = allIds[0];
      }
      if (!this.selectionAnchorId || !this.selectedEditLineIds.has(this.selectionAnchorId)) {
        this.selectionAnchorId = allIds[0];
      }
      this._applySelectionHighlights();
      this._syncEditSelectionUI();
      this._syncAlignmentIssueUI();
    }

    moveEditSelection(direction, { extend = false } = {}) {
      const list = Array.isArray(this.state.lyrics) ? this.state.lyrics : [];
      if (list.length === 0) return;
      const step = direction < 0 ? -1 : 1;

      let targetIdx;
      if (!this.selectedEditLineId) {
        targetIdx = step < 0 ? list.length - 1 : 0;
      } else {
        const currentIdx = list.findIndex((line) => line.id === this.selectedEditLineId);
        if (currentIdx === -1) {
          targetIdx = step < 0 ? list.length - 1 : 0;
        } else {
          targetIdx = Math.max(0, Math.min(list.length - 1, currentIdx + step));
        }
      }

      const targetLine = list[targetIdx];
      if (!targetLine) return;
      this.selectEditLine(targetLine.id, !extend, { shiftKey: extend });

      const row = this.editLyricsList?.querySelector?.(`.edit-line-item[data-line-id="${this._escapeSelectorValue(targetLine.id)}"]`);
      row?.scrollIntoView?.({ block: "nearest" });
    }

    _applySelectionHighlights() {
      if (!this.editLyricsList?.querySelectorAll) return;
      const allItems = this.editLyricsList.querySelectorAll(".edit-line-item");
      allItems.forEach((el) => {
        const id = el.dataset.lineId;
        el.classList.toggle("selected", this.selectedEditLineIds.has(id));
        el.classList.toggle("selected-primary", this.selectedEditLineIds.size > 1 && id === this.selectedEditLineId);
      });
    }

    _syncEditOpsButtonsState() {
      const list = Array.isArray(this.state.lyrics) ? this.state.lyrics : [];
      const count = this.selectedEditLineIds.size;

      if (this.editAddLineBtn) {
        this.editAddLineBtn.disabled = !this.state.track;
      }

      if (count === 0) {
        if (this.editSplitLineBtn) this.editSplitLineBtn.disabled = true;
        if (this.editMergeLinesBtn) this.editMergeLinesBtn.disabled = true;
        if (this.editDeleteLinesBtn) this.editDeleteLinesBtn.disabled = true;
        return;
      }

      if (count === 1) {
        const idx = list.findIndex((line) => line.id === this.selectedEditLineId);
        const line = idx >= 0 ? list[idx] : null;
        if (this.editSplitLineBtn) {
          this.editSplitLineBtn.disabled = !line || String(line.text || "").trim().length < 2;
        }
        if (this.editMergeLinesBtn) {
          this.editMergeLinesBtn.disabled = idx === -1 || idx + 1 >= list.length;
        }
        if (this.editDeleteLinesBtn) {
          this.editDeleteLinesBtn.disabled = false;
        }
        return;
      }

      if (this.editSplitLineBtn) this.editSplitLineBtn.disabled = true;
      if (this.editMergeLinesBtn) this.editMergeLinesBtn.disabled = false;
      if (this.editDeleteLinesBtn) this.editDeleteLinesBtn.disabled = false;
    }

    _syncEditSelectionUI() {
      const total = Array.isArray(this.state.lyrics) ? this.state.lyrics.length : 0;
      const count = this.selectedEditLineIds.size;

      if (this.editLineCount) {
        this.editLineCount.textContent = count > 1 ? `${count}/${total}줄 선택` : `총 ${total}줄`;
      }

      if (this.editSelectionBadge) {
        if (count > 1) {
          this.editSelectionBadge.style.display = "";
          this.editSelectionBadge.textContent = `${count}줄 선택됨`;
        } else {
          this.editSelectionBadge.style.display = "none";
          this.editSelectionBadge.textContent = "0줄 선택됨";
        }
      }

      if (count === 0) {
        this.clearSelectedLineUI();
      } else if (count === 1) {
        const line = this.getSelectedEditLine();
        if (line) {
          this.updateSelectedLineUI(line);
        } else {
          this.clearSelectedLineUI();
        }
      } else {
        if (this.editLineTextInput) {
          this.editLineTextInput.value = "";
          this.editLineTextInput.placeholder = `${count}줄 선택됨 — 일괄 싱크 이동·병합·삭제 가능`;
          this.editLineTextInput.disabled = true;
        }
        if (this.editLineTimeInput) {
          this.editLineTimeInput.value = "";
          this.editLineTimeInput.disabled = true;
        }
        this._displayedTimeValue = null;
        if (this.editSyncCurrentBtn) this.editSyncCurrentBtn.disabled = true;
        if (this.editLineDec5) this.editLineDec5.disabled = false;
        if (this.editLineDec1) this.editLineDec1.disabled = false;
        if (this.editLineInc1) this.editLineInc1.disabled = false;
        if (this.editLineInc5) this.editLineInc5.disabled = false;
      }

      this._syncEditOpsButtonsState();
    }

    updateSelectedLineUI(line) {
      if (!line) return;
      const timeFormatted = this.lyricsCore.formatClock(line.start, true);
      this._displayedTimeValue = timeFormatted;
      if (this.editLineTextInput) {
        this.editLineTextInput.value = line.text;
        this.editLineTextInput.placeholder = "가사 내용 입력";
        this.editLineTextInput.disabled = false;
      }
      if (this.editLineTimeInput) {
        this.editLineTimeInput.value = timeFormatted;
        this.editLineTimeInput.disabled = false;
      }
      if (this.editSyncCurrentBtn) this.editSyncCurrentBtn.disabled = false;
      if (this.editLineDec5) this.editLineDec5.disabled = false;
      if (this.editLineDec1) this.editLineDec1.disabled = false;
      if (this.editLineInc1) this.editLineInc1.disabled = false;
      if (this.editLineInc5) this.editLineInc5.disabled = false;

      // 좌측 목록 UI 반영
      const row = this.editLyricsList?.querySelector?.(`.edit-line-item[data-line-id="${this._escapeSelectorValue(line.id)}"]`);
      if (row) {
        const timeEl = row.querySelector(".edit-line-time");
        if (timeEl) timeEl.textContent = timeFormatted;
        const textEl = row.querySelector(".edit-line-text");
        if (textEl) textEl.textContent = line.text;
      }
    }

    clearSelectedLineUI() {
      if (this.editLineTextInput) {
        this.editLineTextInput.value = "";
        this.editLineTextInput.placeholder = "선택된 가사 없음";
        this.editLineTextInput.disabled = true;
      }
      if (this.editLineTimeInput) {
        this.editLineTimeInput.value = "";
        this.editLineTimeInput.disabled = true;
      }
      this._displayedTimeValue = null;
      if (this.editSyncCurrentBtn) this.editSyncCurrentBtn.disabled = true;
      if (this.editLineDec5) this.editLineDec5.disabled = true;
      if (this.editLineDec1) this.editLineDec1.disabled = true;
      if (this.editLineInc1) this.editLineInc1.disabled = true;
      if (this.editLineInc5) this.editLineInc5.disabled = true;
    }

    _markLineResolvedIfLowConfidence(line) {
      if (
        line &&
        this.lyricsCore.isResolvableConfidenceValue(line) &&
        line.syncResolved !== true
      ) {
        line.syncResolved = true;
        return true;
      }
      return false;
    }

    _getAlignmentIssueSummary() {
      return this.lyricsCore.summarizeForcedAlignmentIssues(
        this.state.lyrics,
        this.state.lyricsSource,
        Boolean(this.state.syncReviewed)
      );
    }

    _syncAlignmentIssueUI() {
      const summary = this._getAlignmentIssueSummary();
      const forcedAlignSource = this.lyricsCore?.LYRICS_SOURCE?.FORCED_ALIGN || "forced_align";
      if (this.state.lyricsSource === forcedAlignSource && !this.state.syncReviewed) {
        this.state.lastAlignmentQuality = summary.hasIssues ? summary.quality : null;
      }

      if (this.editIssueBar && this.editIssueText) {
        if (summary.unresolvedCount > 0) {
          this.editIssueBar.style.display = "";
          this.editIssueBar.classList.remove("resolved");
          if (this.editIssueIcon) this.editIssueIcon.innerHTML = ICON_ISSUE_WARN;
          this.editIssueText.textContent = summary.resolvedCount > 0
            ? `${summary.unresolvedCount}줄 남음 · ${summary.resolvedCount}줄 완료`
            : `${summary.unresolvedCount}줄 남음`;
          if (this.editNextIssueBtn) {
            this.editNextIssueBtn.style.display = "";
            this.editNextIssueBtn.disabled = false;
          }
          if (this.editResolveIssueBtn) {
            this.editResolveIssueBtn.style.display = "";
          }
        } else if (summary.resolvedCount > 0) {
          this.editIssueBar.style.display = "";
          this.editIssueBar.classList.add("resolved");
          if (this.editIssueIcon) this.editIssueIcon.innerHTML = ICON_ISSUE_CHECK;
          this.editIssueText.textContent = "모두 확인됨 · 저장 시 Y로 반영";
          if (this.editNextIssueBtn) {
            this.editNextIssueBtn.style.display = "none";
          }
          if (this.editResolveIssueBtn) {
            this.editResolveIssueBtn.style.display = "none";
          }
        } else {
          this.editIssueBar.style.display = "none";
          this.editIssueBar.classList.remove("resolved");
          if (this.editIssueIcon) this.editIssueIcon.innerHTML = "";
          this.editIssueText.textContent = "";
        }
      }

      if (this.editResolveIssueBtn) {
        let hasSelectedUnresolved = false;
        for (const id of this.selectedEditLineIds) {
          if (summary.issueById[id] && !summary.issueById[id].resolved) {
            hasSelectedUnresolved = true;
            break;
          }
        }
        this.editResolveIssueBtn.disabled = !hasSelectedUnresolved;
      }
    }

    jumpToNextIssueLine({ includeCurrent = false } = {}) {
      const summary = this._getAlignmentIssueSummary();
      if (summary.unresolvedIds.length === 0) return false;
      const list = Array.isArray(this.state.lyrics) ? this.state.lyrics : [];
      const unresolvedSet = new Set(summary.unresolvedIds);
      const currentIdx = this.selectedEditLineId
        ? list.findIndex((line) => line.id === this.selectedEditLineId)
        : -1;

      const startIdx = includeCurrent ? Math.max(0, currentIdx) : currentIdx + 1;
      let targetId = null;
      for (let i = startIdx; i < list.length; i += 1) {
        if (unresolvedSet.has(list[i].id)) {
          targetId = list[i].id;
          break;
        }
      }
      if (!targetId) {
        targetId = summary.unresolvedIds[0];
      }

      this.selectEditLine(targetId, true);
      const row = this.editLyricsList?.querySelector?.(`.edit-line-item[data-line-id="${this._escapeSelectorValue(targetId)}"]`);
      row?.scrollIntoView?.({ block: "nearest" });
      return true;
    }

    markSelectedIssuesResolved() {
      if (!this.lyricsCore?.resolveLyricLineIssues) return false;
      const res = this.lyricsCore.resolveLyricLineIssues(this.state.lyrics, this.selectedEditLineIds);
      if (res.resolvedCount === 0) return false;

      this._pushUndoSnapshot();
      this.state.lyrics = res.lyrics;
      this.renderEditView();
      this._bumpTrackEditRevision();
      this.callbacks.onLyricTextChange?.();
      if (this._getAlignmentIssueSummary().unresolvedCount > 0) {
        this.jumpToNextIssueLine();
      }
      return true;
    }

    adjustSelectedLine(delta) {
      if (this.selectedEditLineIds.size === 0) return;
      const beforeSummary = this._getAlignmentIssueSummary();
      const res = this.lyricsCore.shiftSelectedLyricLines(
        this.state.lyrics,
        this.selectedEditLineIds,
        delta
      );
      if (res.movedCount === 0) return;

      this._pushUndoSnapshot();
      this.state.lyrics = res.lyrics;

      const afterSummary = this._getAlignmentIssueSummary();
      if (afterSummary.resolvedCount !== beforeSummary.resolvedCount) {
        this.renderEditView();
      } else {
        if (this.editLyricsList) {
          for (const line of this.state.lyrics) {
            if (!this.selectedEditLineIds.has(line.id)) continue;
            const row = this.editLyricsList.querySelector?.(`.edit-line-item[data-line-id="${this._escapeSelectorValue(line.id)}"]`);
            const timeEl = row?.querySelector?.(".edit-line-time");
            if (timeEl) timeEl.textContent = this.lyricsCore.formatClock(line.start, true);
          }
        }
        this._syncEditSelectionUI();
        this._syncAlignmentIssueUI();
      }
      this._bumpTrackEditRevision();
      this.callbacks.onLyricTextChange?.();
    }

    syncSelectedLineWithAudio() {
      if (this.selectedEditLineIds.size !== 1) return;
      const line = this.getSelectedEditLine();
      if (!line || !this.callbacks.onGetCurrentTime) return;
      const currentAudioTime = this.callbacks.onGetCurrentTime();
      if (Number.isFinite(currentAudioTime)) {
        this._pushUndoSnapshot();
        line.start = this.lyricsCore.adjustTimestamp(currentAudioTime - this.state.syncOffset, 0);
        const resolvedIssue = this._markLineResolvedIfLowConfidence(line);
        if (resolvedIssue) {
          this.renderEditView();
        } else {
          this.updateSelectedLineUI(line);
          this._syncAlignmentIssueUI();
        }
        this._bumpTrackEditRevision();
        this.callbacks.onLyricTextChange?.();
      }
    }

    addEditLine() {
      if (!this.state.track) return null;
      this._pushUndoSnapshot();
      const res = this.lyricsCore.insertLyricLine(
        this.state.lyrics,
        this.selectedEditLineId,
        {
          currentTime: this.callbacks.onGetCurrentTime?.() || 0,
          syncOffset: this.state.syncOffset || 0
        }
      );
      this.state.lyrics = res.lyrics;
      const newId = res.insertedLine.id;
      this.selectedEditLineIds = new Set([newId]);
      this.selectedEditLineId = newId;
      this.selectionAnchorId = newId;
      this.renderEditView();
      this.editLineTextInput?.focus?.();
      this._bumpTrackEditRevision();
      this.callbacks.onLyricTextChange?.();
      return res.insertedLine;
    }

    splitSelectedLine() {
      if (this.selectedEditLineIds.size !== 1 || !this.selectedEditLineId) return false;
      const splitOffset = this.editLineTextInput && Number.isInteger(this.editLineTextInput.selectionStart)
        ? this.editLineTextInput.selectionStart
        : null;
      const res = this.lyricsCore.splitLyricLine(this.state.lyrics, this.selectedEditLineId, splitOffset);
      if (!res.ok) return false;

      this._pushUndoSnapshot();
      this.state.lyrics = res.lyrics;
      this.selectedEditLineIds = new Set([res.firstLine.id]);
      this.selectedEditLineId = res.firstLine.id;
      this.selectionAnchorId = res.firstLine.id;
      this.renderEditView();
      this._bumpTrackEditRevision();
      this.callbacks.onLyricTextChange?.();
      return true;
    }

    mergeSelectedLines() {
      const res = this.lyricsCore.mergeLyricLines(this.state.lyrics, this.selectedEditLineIds);
      if (!res.ok) return false;

      this._pushUndoSnapshot();
      this.state.lyrics = res.lyrics;
      this.selectedEditLineIds = new Set([res.mergedLine.id]);
      this.selectedEditLineId = res.mergedLine.id;
      this.selectionAnchorId = res.mergedLine.id;
      this.renderEditView();
      this._bumpTrackEditRevision();
      this.callbacks.onLyricTextChange?.();
      return true;
    }

    deleteSelectedLines() {
      const res = this.lyricsCore.deleteLyricLines(this.state.lyrics, this.selectedEditLineIds);
      if (res.deletedCount === 0) return false;

      this._pushUndoSnapshot();
      this.state.lyrics = res.lyrics;
      if (res.nextSelectedId) {
        this.selectedEditLineIds = new Set([res.nextSelectedId]);
        this.selectedEditLineId = res.nextSelectedId;
        this.selectionAnchorId = res.nextSelectedId;
      } else {
        this.selectedEditLineIds = new Set();
        this.selectedEditLineId = null;
        this.selectionAnchorId = null;
      }
      this.renderEditView();
      this._bumpTrackEditRevision();
      this.callbacks.onLyricTextChange?.();
      return true;
    }

    renderEditView() {
      if (!this.editLyricsList) return;

      const list = Array.isArray(this.state.lyrics) ? this.state.lyrics : [];
      if (list.length === 0) {
        this.selectedEditLineIds = new Set();
        this.selectedEditLineId = null;
        this.selectionAnchorId = null;
        this.editLyricsList.innerHTML = `
          <div class="empty-state" style="padding: 40px 20px; text-align: center; color: var(--muted);">
            <p>등록된 가사가 없습니다.<br>'+ 줄 추가'를 누르거나 우측 가사 생성 도구를 실행하세요.</p>
          </div>
        `;
        this._syncEditSelectionUI();
        this._syncAlignmentIssueUI();
        this._updateUndoRedoButtons();
        return;
      }

      const validIdSet = new Set(list.map((line) => line.id));
      const keptSelected = Array.from(this.selectedEditLineIds).filter((id) => validIdSet.has(id));
      if (keptSelected.length === 0) {
        const firstId = list[0].id;
        this.selectedEditLineIds = new Set([firstId]);
        this.selectedEditLineId = firstId;
        this.selectionAnchorId = firstId;
      } else {
        this.selectedEditLineIds = new Set(keptSelected);
        if (!this.selectedEditLineId || !this.selectedEditLineIds.has(this.selectedEditLineId)) {
          this.selectedEditLineId = keptSelected[0];
        }
        if (!this.selectionAnchorId || !validIdSet.has(this.selectionAnchorId)) {
          this.selectionAnchorId = this.selectedEditLineId;
        }
      }

      const isMulti = this.selectedEditLineIds.size > 1;
      const issueSummary = this._getAlignmentIssueSummary();
      this.editLyricsList.innerHTML = list.map((line) => {
        const isSelected = this.selectedEditLineIds.has(line.id);
        const isPrimary = isMulti && line.id === this.selectedEditLineId;
        const issue = issueSummary.issueById[line.id] || null;
        const issueClass = issue && !issue.resolved ? "has-issue" : "";
        const issueBadgeHtml = issue
          ? (issue.resolved
            ? `<span class="edit-line-issue-badge resolved" title="확인 완료" aria-label="확인 완료">${ICON_ISSUE_CHECK}</span>`
            : issue.kind === "unaligned"
              ? `<span class="edit-line-issue-badge" title="음성 매칭 실패 · 싱크 확인 필요" aria-label="미정렬">!</span>`
              : `<span class="edit-line-issue-badge low" title="싱크 정확도 낮음 · 확인 필요" aria-label="저신뢰">?</span>`)
          : "";
        const safeId = this.lyricsCore.escapeHtml(String(line.id ?? ""));
        return `
          <div class="edit-line-item ${isSelected ? "selected" : ""} ${isPrimary ? "selected-primary" : ""} ${issueClass}" data-line-id="${safeId}">
            <span class="edit-line-time">${this.lyricsCore.formatClock(line.start, true)}</span>
            <span class="edit-line-text">${this.lyricsCore.escapeHtml(line.text)}</span>
            ${issueBadgeHtml}
          </div>
        `;
      }).join("");

      this._syncEditSelectionUI();
      this._syncAlignmentIssueUI();
      this._updateUndoRedoButtons();
    }

    setEnabled(enabled) {
      if (this.editAddLineBtn) {
        this.editAddLineBtn.disabled = !enabled;
      }
    }
  }

  const exportsObj = { LyricsViewer };
  if (typeof module !== "undefined" && module.exports) {
    module.exports = exportsObj;
  }
  if (root) {
    root.LyricsViewer = LyricsViewer;
  }
})(typeof window !== "undefined" ? window : globalThis);
