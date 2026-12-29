class LyricsViewer {
  constructor(state, callbacks) {
    this.state = state;
    this.callbacks = callbacks; // { onSeek, onOffsetChange, onLyricTextChange, onToggleEditView, onGetCurrentTime }
    this.lyricsList = document.querySelector("#lyricsList");
    this.syncOffsetBadge = document.querySelector("#syncOffsetBadge");
    this.resumeScrollBtn = document.querySelector("#resumeScrollBtn");

    // 전용 가사 편집 화면 요소들
    this.editLyricsList = document.querySelector("#editLyricsList");
    this.editLineCount = document.querySelector("#editLineCount");
    this.editLineTextInput = document.querySelector("#editLineTextInput");
    this.editLineTimeInput = document.querySelector("#editLineTimeInput");
    this.editSyncCurrentBtn = document.querySelector("#editSyncCurrentBtn");
    this.editLineDec5 = document.querySelector("#editLineDec5");
    this.editLineDec1 = document.querySelector("#editLineDec1");
    this.editLineInc1 = document.querySelector("#editLineInc1");
    this.editLineInc5 = document.querySelector("#editLineInc5");
    this.selectedEditLineId = null;

    this.isUserScrolling = false;
    this.scrollTimeout = null;

    this._initEvents();
  }

  _initEvents() {
    if (this.resumeScrollBtn) {
      this.resumeScrollBtn.addEventListener("click", () => this.resumeAutoScroll());
    }

    // 수동 스크롤 감지 (마우스 휠, 터치)
    this.lyricsList.addEventListener("wheel", () => this.handleUserScroll(), { passive: true });
    this.lyricsList.addEventListener("touchmove", () => this.handleUserScroll(), { passive: true });

    // 감상 뷰 가사 줄 클릭 시 해당 시점으로 이동
    this.lyricsList.addEventListener("click", (event) => {
      const seekButton = event.target.closest(".lyric-seek");
      if (!seekButton) return;

      const start = Number(seekButton.dataset.start);
      this.callbacks.onSeek(Math.max(start - this.state.syncOffset, 0));
    });

    // --- 가사 편집 뷰 전용 이벤트 바인딩 ---
    if (this.editLyricsList) {
      this.editLyricsList.addEventListener("click", (event) => {
        const item = event.target.closest(".edit-line-item");
        if (!item) return;
        const lineId = item.dataset.lineId;
        this.selectEditLine(lineId, true);
      });
    }

    if (this.editLineTextInput) {
      this.editLineTextInput.addEventListener("input", () => {
        const line = this.getSelectedEditLine();
        if (!line) return;
        line.text = this.editLineTextInput.value;
        const row = this.editLyricsList?.querySelector(`.edit-line-item[data-line-id="${this._escapeSelectorValue(line.id)}"]`);
        if (row) {
          const textEl = row.querySelector(".edit-line-text");
          if (textEl) textEl.textContent = line.text;
        }
        this.callbacks.onLyricTextChange();
      });
    }

    if (this.editLineTimeInput) {
      const applyTimeInput = () => {
        const line = this.getSelectedEditLine();
        if (!line) return;
        const nextVal = window.lyricsCore.parseTimeString(this.editLineTimeInput.value);
        if (!isNaN(nextVal)) {
          line.start = window.lyricsCore.adjustTimestamp(nextVal, 0);
        }
        this.updateSelectedLineUI(line);
        this.callbacks.onLyricTextChange();
      };

      this.editLineTimeInput.addEventListener("change", applyTimeInput);
      this.editLineTimeInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          applyTimeInput();
          this.editLineTimeInput.blur();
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
  }

  _escapeSelectorValue(val) {
    const str = String(val ?? "");
    if (typeof window !== "undefined" && window.CSS && typeof window.CSS.escape === "function") {
      return window.CSS.escape(str);
    }
    return str.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  }

  render() {
    clearTimeout(this.scrollTimeout);
    this.isUserScrolling = false;
    if (this.resumeScrollBtn) {
      this.resumeScrollBtn.classList.remove("visible");
    }

    if (this.state.lyrics.length === 0) {
      this.lyricsList.className = "lyrics-list empty";
      if (this.state.embeddedLyricsLines && this.state.embeddedLyricsLines.length > 0) {
        const plainOriginLabel = window.lyricsCore?.resolvePlainLyricsSourceLabel
          ? window.lyricsCore.resolvePlainLyricsSourceLabel(this.state.plainLyricsSource)
          : "가사 텍스트";
        this.lyricsList.innerHTML = `
          <div class="empty-state">
            <h3>${window.lyricsCore.escapeHtml(plainOriginLabel)} 감지됨 (${this.state.embeddedLyricsLines.length}줄)</h3>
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
      .map(
        (line) => {
          const timeStr = window.lyricsCore.formatClock(line.start);
          const safeId = window.lyricsCore.escapeHtml(String(line.id ?? ""));
          const safeStart = window.lyricsCore.clampTime(Number(line.start));
          return `
            <div class="lyric-line" data-line-id="${safeId}">
              <div class="lyric-seek-wrap">
                <span class="lyric-timestamp">${timeStr}</span>
                <button class="lyric-seek" type="button" data-start="${safeStart}">
                  <strong>${window.lyricsCore.escapeHtml(line.text)}</strong>
                </button>
              </div>
            </div>
          `;
        }
      )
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
    if (!this.state.activeLineId) return;
    const activeRow = this.lyricsList.querySelector(`.lyric-line[data-line-id="${this._escapeSelectorValue(this.state.activeLineId)}"]`);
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
    const activeIndex = window.lyricsCore.getActiveLineIndex(this.state.lyrics, currentTime, this.state.syncOffset);
    const activeLine = this.state.lyrics[activeIndex] || null;
    const activeLineId = activeLine ? activeLine.id : null;

    if (activeLineId !== this.state.activeLineId) {
      const prevActiveLineId = this.state.activeLineId;
      this.state.activeLineId = activeLineId;

      if (prevActiveLineId) {
        const prevRow = this.lyricsList.querySelector(`.lyric-line[data-line-id="${this._escapeSelectorValue(prevActiveLineId)}"]`);
        if (prevRow) prevRow.classList.remove("active");
      }

      if (activeLineId) {
        const activeRow = this.lyricsList.querySelector(`.lyric-line[data-line-id="${this._escapeSelectorValue(activeLineId)}"]`);
        if (activeRow) {
          activeRow.classList.add("active");
          if (!this.state.editMode && !this.isUserScrolling) {
            this.scrollToActiveLine(false);
          }
        }
      }
    }

    window.lyricsPlayer.updateFloatingLine({
      previous: this.state.lyrics[activeIndex - 1]?.text || "",
      current: activeLine?.text || "No lyric line",
      next: this.state.lyrics[activeIndex + 1]?.text || "",
      isPlaying: isPlaying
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
    this.syncOffsetBadge.textContent = `Offset ${this.state.syncOffset >= 0 ? "+" : ""}${this.state.syncOffset.toFixed(1)}s`;
    this.syncOffsetBadge.style.color = this.state.syncOffset === 0 ? "var(--muted)" : "var(--warning)";

    if (!silent) {
      this._bumpTrackEditRevision();
      this.callbacks.onOffsetChange();
    }
  }

  toggleEditMode(forceState = null) {
    const wasEditMode = this.state.editMode;
    this.state.editMode = typeof forceState === "boolean" ? forceState : !this.state.editMode;

    if (wasEditMode && !this.state.editMode) {
      // 편집 완료(Done 클릭) 시점에만 타임스탬프 순서대로 가사를 한 번에 정렬
      this.state.lyrics.sort((a, b) => a.start - b.start);
      this.selectedEditLineId = null;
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
        this.callbacks.onEditDone();
      } else {
        this.callbacks.onLyricTextChange();
      }
    }
  }

  getSelectedEditLine() {
    if (!this.selectedEditLineId) return null;
    return this.state.lyrics.find((l) => l.id === this.selectedEditLineId) || null;
  }

  resetEditSelection() {
    this.selectedEditLineId = null;
  }

  commitActiveEditInputs() {
    if (!this.state.editMode) return;
    const line = this.getSelectedEditLine();
    if (!line) return;
    let changed = false;
    if (this.editLineTextInput && !this.editLineTextInput.disabled && line.text !== this.editLineTextInput.value) {
      line.text = this.editLineTextInput.value;
      changed = true;
    }
    if (this.editLineTimeInput && !this.editLineTimeInput.disabled) {
      const parsedTime = window.lyricsCore.parseTimeString(this.editLineTimeInput.value);
      if (!isNaN(parsedTime)) {
        const nextStart = window.lyricsCore.adjustTimestamp(parsedTime, 0);
        if (nextStart !== line.start) {
          line.start = nextStart;
          changed = true;
        }
      }
    }
    if (changed) {
      this._bumpTrackEditRevision();
      this.callbacks.onLyricTextChange?.();
    }
  }

  selectEditLine(lineId, seekAudio = true) {
    this.selectedEditLineId = lineId;
    const line = this.getSelectedEditLine();

    // 1. 목록 선택 하이라이트 갱신
    if (this.editLyricsList) {
      const allItems = this.editLyricsList.querySelectorAll(".edit-line-item");
      allItems.forEach((el) => {
        el.classList.toggle("selected", el.dataset.lineId === lineId);
      });
    }

    // 2. 우측 도구 패널 인풋 및 버튼 활성화/값 바인딩
    if (line) {
      this.updateSelectedLineUI(line);
      if (seekAudio && this.callbacks.onSeek) {
        this.callbacks.onSeek(Math.max(line.start - this.state.syncOffset, 0));
      }
    } else {
      this.clearSelectedLineUI();
    }
  }

  updateSelectedLineUI(line) {
    if (!line) return;
    const timeFormatted = window.lyricsCore.formatClock(line.start, true);
    if (this.editLineTextInput) {
      this.editLineTextInput.value = line.text;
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
    const row = this.editLyricsList?.querySelector(`.edit-line-item[data-line-id="${this._escapeSelectorValue(line.id)}"]`);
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
      this.editLineTextInput.disabled = true;
    }
    if (this.editLineTimeInput) {
      this.editLineTimeInput.value = "";
      this.editLineTimeInput.disabled = true;
    }
    if (this.editSyncCurrentBtn) this.editSyncCurrentBtn.disabled = true;
    if (this.editLineDec5) this.editLineDec5.disabled = true;
    if (this.editLineDec1) this.editLineDec1.disabled = true;
    if (this.editLineInc1) this.editLineInc1.disabled = true;
    if (this.editLineInc5) this.editLineInc5.disabled = true;
  }

  adjustSelectedLine(delta) {
    const line = this.getSelectedEditLine();
    if (!line) return;
    line.start = window.lyricsCore.adjustTimestamp(line.start, delta);
    this.updateSelectedLineUI(line);
    this.callbacks.onLyricTextChange();
  }

  syncSelectedLineWithAudio() {
    const line = this.getSelectedEditLine();
    if (!line || !this.callbacks.onGetCurrentTime) return;
    const currentAudioTime = this.callbacks.onGetCurrentTime();
    if (Number.isFinite(currentAudioTime)) {
      line.start = window.lyricsCore.adjustTimestamp(currentAudioTime - this.state.syncOffset, 0);
      this.updateSelectedLineUI(line);
      this.callbacks.onLyricTextChange();
    }
  }

  renderEditView() {
    if (!this.editLyricsList) return;

    if (this.editLineCount) {
      this.editLineCount.textContent = `총 ${this.state.lyrics.length}줄`;
    }

    if (this.state.lyrics.length === 0) {
      this.editLyricsList.innerHTML = `
        <div class="empty-state" style="padding: 40px 20px; text-align: center; color: var(--muted);">
          <p>등록된 가사가 없습니다.<br>우측 가사 생성 도구를 실행하거나 가사 텍스트를 입력해 가사를 생성하세요.</p>
        </div>
      `;
      this.clearSelectedLineUI();
      return;
    }

    this.editLyricsList.innerHTML = this.state.lyrics.map((line) => {
      const isSelected = line.id === this.selectedEditLineId;
      const safeId = window.lyricsCore.escapeHtml(String(line.id ?? ""));
      return `
        <div class="edit-line-item ${isSelected ? "selected" : ""}" data-line-id="${safeId}">
          <span class="edit-line-time">${window.lyricsCore.formatClock(line.start, true)}</span>
          <span class="edit-line-text">${window.lyricsCore.escapeHtml(line.text)}</span>
        </div>
      `;
    }).join("");

    // 선택된 라인이 없거나 유효하지 않으면 첫 번째 라인 자동 선택
    if (!this.selectedEditLineId || !this.state.lyrics.some(l => l.id === this.selectedEditLineId)) {
      this.selectEditLine(this.state.lyrics[0].id, false);
    } else {
      this.selectEditLine(this.selectedEditLineId, false);
    }
  }

  setEnabled() {}
}

window.LyricsViewer = LyricsViewer;
