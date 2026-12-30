// UI Elements for main orchestration
const trackTitle = document.querySelector("#trackTitle");
const trackArtist = document.querySelector("#trackArtist");
const trackAlbumMeta = document.querySelector("#trackAlbumMeta");
const trackStatusBadge = document.querySelector("#trackStatusBadge");
const trackStatus = document.querySelector("#trackStatus");
const albumArt = document.querySelector("#albumArt");
const albumArtPlaceholder = document.querySelector("#albumArtPlaceholder");

// Action & Lyrics Bar Elements
const analyzeButton = document.querySelector("#analyzeButton");
const alignButton = document.querySelector("#alignButton");
const mainAnalysisActions = document.querySelector("#mainAnalysisActions");
const mainPrimaryCtaBtn = document.querySelector("#mainPrimaryCtaBtn");
const mainPlainLyricsButton = document.querySelector("#mainPlainLyricsButton");
const mainAiMoreWrap = document.querySelector("#mainAiMoreWrap");
const mainAiMoreBtn = document.querySelector("#mainAiMoreBtn");
const mainAiMoreMenu = document.querySelector("#mainAiMoreMenu");
const menuPlainLyricsBtn = document.querySelector("#menuPlainLyricsBtn");
const menuReanalyzeBtn = document.querySelector("#menuReanalyzeBtn");
const menuFallbackSttBtn = document.querySelector("#menuFallbackSttBtn");
const menuFallbackSttAlignBtn = document.querySelector("#menuFallbackSttAlignBtn");
const mainAlignButton = document.querySelector("#mainAlignButton");
const menuVocalDivider = document.querySelector("#menuVocalDivider");
const menuCacheDivider = document.querySelector("#menuCacheDivider");
const menuDeleteCacheBtn = document.querySelector("#menuDeleteCacheBtn");
const mainVocalIsolationToggle = document.querySelector("#mainVocalIsolationToggle");
const editVocalIsolationToggle = document.querySelector("#editVocalIsolationToggle");
const alignmentNoticeBanner = document.querySelector("#alignmentNoticeBanner");
const alignmentNoticeIcon = document.querySelector("#alignmentNoticeIcon");
const alignmentNoticeText = document.querySelector("#alignmentNoticeText");
const noticeEditPlainBtn = document.querySelector("#noticeEditPlainBtn");
const noticeVocalRetryBtn = document.querySelector("#noticeVocalRetryBtn");
const noticeFallbackSttBtn = document.querySelector("#noticeFallbackSttBtn");
const dismissAlignmentNoticeBtn = document.querySelector("#dismissAlignmentNoticeBtn");
const syncBackButton = document.querySelector("#syncBackButton");
const syncFineBackButton = document.querySelector("#syncFineBackButton");
const syncFineForwardButton = document.querySelector("#syncFineForwardButton");
const syncForwardButton = document.querySelector("#syncForwardButton");
const resetSyncButton = document.querySelector("#resetSyncButton");
const exportLrcButton = document.querySelector("#exportLrcButton");
const exportVttButton = document.querySelector("#exportVttButton");
const deleteCacheButton = document.querySelector("#deleteCacheButton");
const devBatchAlignBtn = document.querySelector("#devBatchAlignBtn");
const devBatchAlignBar = document.querySelector("#devBatchAlignBar");
const devBatchAlignText = document.querySelector("#devBatchAlignText");
const devBatchAlignCloseBtn = document.querySelector("#devBatchAlignCloseBtn");
const playlistList = document.querySelector("#playlistList");

// Persistent Player Bar Elements
const playerBarTitle = document.querySelector("#playerBarTitle");
const playerBarArtist = document.querySelector("#playerBarArtist");
const playerBarArt = document.querySelector("#playerBarArt");
const playerBarPlaceholder = document.querySelector("#playerBarPlaceholder");

// Edit Header Elements
const editTrackTitle = document.querySelector("#editTrackTitle");
const editTrackArt = document.querySelector("#editTrackArt");
const editTrackArtPlaceholder = document.querySelector("#editTrackArtPlaceholder");

const { escapeHtml, resolveTrackMeta } = window.lyricsCore;

// Global State
const state = {
  playlist: [],
  currentIndex: -1,
  track: null,
  lyrics: [],
  lyricsSource: null,
  activeLineId: null,
  syncOffset: 0,
  floatingVisible: false,
  isTranscribing: false,
  vocalModelInstalled: false,
  settings: {
    theme: "lyra",
    model: "base",
    language: null,
    geminiApiKey: "",
    autoAnalyzeMode: "off",
    lrclibPreLookup: true,
    vocalIsolation: false
  },
  editMode: false,
  shuffle: false,
  shuffleQueue: [],
  repeatMode: "all",
  isAutoAnalyzing: false,
  isDevBatchAligning: false,
  alignSuggestedTrackKey: null,
  lastAlignmentQuality: null,
  syncReviewed: false,
  lrclibMissedTrackKey: null,
  alignmentNoticeDismissedTrackKey: null,
  missingTrackKey: null,
  embeddedLyricsLines: null,
  plainLyricsSource: null,
  history: [],
  forwardHistory: [],
  playlistFilter: "",
};

function updateTrackAlbumMeta(track) {
  if (!trackAlbumMeta) return;
  if (!track) {
    trackAlbumMeta.textContent = "";
    trackAlbumMeta.style.display = "none";
    return;
  }
  const meta = resolveTrackMeta(track);
  const parts = [];
  if (meta.album) parts.push(meta.album);
  if (meta.year) parts.push(meta.year);
  if (meta.trackNumber) {
    parts.push(meta.totalTracks ? `Track ${meta.trackNumber}/${meta.totalTracks}` : `Track ${meta.trackNumber}`);
  }
  if (parts.length > 0) {
    trackAlbumMeta.textContent = parts.join(" · ");
    trackAlbumMeta.title = parts.join(" · ");
    trackAlbumMeta.style.display = "block";
  } else {
    trackAlbumMeta.textContent = "";
    trackAlbumMeta.style.display = "none";
  }
}

function updatePlayerBarInfo(track) {
  if (!playerBarTitle || !playerBarArtist) return;
  if (!track) {
    playerBarTitle.textContent = "No track selected";
    playerBarTitle.title = "선택된 트랙 없음";
    playerBarArtist.textContent = "-";
    playerBarArtist.title = "";
    if (playerBarArt) {
      playerBarArt.src = "";
      playerBarArt.style.display = "none";
    }
    if (playerBarPlaceholder) playerBarPlaceholder.style.display = "flex";
    return;
  }

  const { title, artist } = resolveTrackMeta(track);
  playerBarTitle.textContent = title;
  playerBarTitle.title = title;
  playerBarArtist.textContent = artist;
  playerBarArtist.title = artist;

  if (track.albumArt && playerBarArt) {
    playerBarArt.src = track.albumArt;
    playerBarArt.style.display = "block";
    if (playerBarPlaceholder) playerBarPlaceholder.style.display = "none";
  } else {
    if (playerBarArt) {
      playerBarArt.src = "";
      playerBarArt.style.display = "none";
    }
    if (playerBarPlaceholder) playerBarPlaceholder.style.display = "flex";
  }
}

function isCurrentTrackMissing() {
  return Boolean(
    state.track &&
    state.missingTrackKey &&
    state.missingTrackKey === (state.track.cacheKey || state.track.path)
  );
}

function setTrackStatusText(text) {
  if (!trackStatus) return;
  const next = text || "";
  trackStatus.textContent = next;
  trackStatus.title = next;
}

function updateTrackStatusBadge() {
  if (typeof plainLyricsModal !== "undefined" && plainLyricsModal) {
    plainLyricsModal.setEnabled(Boolean(state.track) && !state.isTranscribing);
  }
  if (!trackStatusBadge) return;
  const isLowConfidence = Boolean(state.lastAlignmentQuality?.isLowConfidence);
  const issueSeverity = isLowConfidence
    ? (state.lastAlignmentQuality?.severity || "major")
    : "none";
  const unresolvedIssueCount = Number(state.lastAlignmentQuality?.unresolvedIssueCount) || 0;
  const badge = window.lyricsCore.describeLyricsBadgeState({
    hasTrack: Boolean(state.track),
    isTranscribing: Boolean(state.isTranscribing),
    isFileMissing: isCurrentTrackMissing(),
    lyricsCount: Array.isArray(state.lyrics) ? state.lyrics.length : 0,
    lyricsSource: state.lyricsSource,
    plainLyricsCount: Array.isArray(state.embeddedLyricsLines) ? state.embeddedLyricsLines.length : 0,
    plainLyricsSource: state.plainLyricsSource,
    isLowConfidence,
    issueSeverity,
    unresolvedIssueCount
  });
  trackStatusBadge.textContent = badge.text;
  const detailedNotice = isLowConfidence
    ? window.lyricsCore.formatLowConfidenceNotice(state.lastAlignmentQuality)
    : "";
  trackStatusBadge.title = detailedNotice || badge.text;
  trackStatusBadge.className = badge.variant
    ? `track-status-badge ${badge.variant}`
    : "track-status-badge";
}

let activeNoticeMode = null;

function updateAlignmentNotice() {
  if (!alignmentNoticeBanner) return;
  const trackKey = state.track?.cacheKey || null;
  const trackIdentity = trackKey || state.track?.path || null;
  if (
    !trackIdentity ||
    state.isTranscribing ||
    (trackKey && state.alignmentNoticeDismissedTrackKey === trackKey)
  ) {
    activeNoticeMode = null;
    if (alignmentNoticeText) alignmentNoticeText.title = "";
    alignmentNoticeBanner.style.display = "none";
    return;
  }

  const isMissingFile = Boolean(state.missingTrackKey && state.missingTrackKey === trackIdentity);
  const forcedIssueSeverity =
    state.lyricsSource === window.lyricsCore.LYRICS_SOURCE.FORCED_ALIGN &&
    !state.syncReviewed &&
    Boolean(state.lastAlignmentQuality?.isLowConfidence)
      ? (state.lastAlignmentQuality?.severity || "major")
      : "none";
  const isLowConfForced = forcedIssueSeverity === "major";
  const isMinorIssuesForced = forcedIssueSeverity === "minor";
  const hasGeminiKey = Boolean((state.settings?.geminiApiKey || "").trim());
  const isAlignSuggested =
    state.lyricsSource === window.lyricsCore.LYRICS_SOURCE.WHISPER &&
    trackKey &&
    state.alignSuggestedTrackKey === trackKey &&
    hasGeminiKey;
  const isLrclibMissed =
    state.lyricsSource === window.lyricsCore.LYRICS_SOURCE.WHISPER &&
    trackKey &&
    state.lrclibMissedTrackKey === trackKey &&
    (!Array.isArray(state.embeddedLyricsLines) || state.embeddedLyricsLines.length === 0);

  if (alignmentNoticeText) {
    alignmentNoticeText.title = "";
  }
  [noticeVocalRetryBtn, noticeEditPlainBtn, noticeFallbackSttBtn].forEach((btn) => {
    btn?.classList?.remove("notice-action-primary");
  });

  if (isMissingFile) {
    activeNoticeMode = "missing_file";
    alignmentNoticeBanner.className = "alignment-notice-banner notice-error";
    if (alignmentNoticeIcon) {
      alignmentNoticeIcon.innerHTML =
        '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>';
    }
    if (alignmentNoticeText) {
      alignmentNoticeText.textContent =
        "원본 음원 파일을 찾을 수 없습니다. 파일이 이동·삭제되었거나 이름이 변경되었을 수 있습니다.";
    }
    if (noticeVocalRetryBtn) {
      noticeVocalRetryBtn.style.display = "none";
    }
    if (noticeEditPlainBtn) {
      noticeEditPlainBtn.textContent = "파일 다시 찾기";
      noticeEditPlainBtn.style.display = "";
      noticeEditPlainBtn.disabled = false;
    }
    if (noticeFallbackSttBtn) {
      noticeFallbackSttBtn.textContent = "목록에서 제거";
      noticeFallbackSttBtn.style.display = "";
      noticeFallbackSttBtn.disabled = false;
    }
    alignmentNoticeBanner.style.display = "flex";
    return;
  }

  if (isLowConfForced) {
    activeNoticeMode = "low_confidence";
    alignmentNoticeBanner.className = "alignment-notice-banner notice-warning";
    if (alignmentNoticeIcon) {
      alignmentNoticeIcon.innerHTML =
        '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>';
    }
    if (alignmentNoticeText) {
      alignmentNoticeText.textContent =
        window.lyricsCore.formatLowConfidenceNotice(state.lastAlignmentQuality) ||
        "싱크 정확도가 낮습니다. 가사 편집으로 조정하거나 보컬 분리·AI 전사를 시도해 보세요.";
    }
    const canOfferVocalRetry =
      state.settings?.sttEngine !== "gemini" &&
      Boolean(state.vocalModelInstalled) &&
      !state.settings?.vocalIsolation;
    if (noticeVocalRetryBtn) {
      noticeVocalRetryBtn.textContent = "보컬 분리로 다시 맞추기";
      noticeVocalRetryBtn.style.display = canOfferVocalRetry ? "" : "none";
      noticeVocalRetryBtn.disabled = false;
      noticeVocalRetryBtn.classList.toggle("notice-action-primary", !hasGeminiKey && canOfferVocalRetry);
    }
    if (noticeEditPlainBtn) {
      noticeEditPlainBtn.textContent = "가사 텍스트 수정";
      noticeEditPlainBtn.style.display = "";
      noticeEditPlainBtn.disabled = false;
      noticeEditPlainBtn.classList.toggle("notice-action-primary", !hasGeminiKey && !canOfferVocalRetry);
    }
    if (noticeFallbackSttBtn) {
      noticeFallbackSttBtn.textContent = hasGeminiKey ? "AI 전사 후 보정" : "AI 전사로 전환";
      noticeFallbackSttBtn.style.display = "";
      noticeFallbackSttBtn.disabled = false;
      noticeFallbackSttBtn.classList.toggle("notice-action-primary", hasGeminiKey);
    }
    alignmentNoticeBanner.style.display = "flex";
    return;
  }

  if (isMinorIssuesForced) {
    activeNoticeMode = "minor_issues";
    alignmentNoticeBanner.className = "alignment-notice-banner notice-minor";
    if (alignmentNoticeIcon) {
      alignmentNoticeIcon.innerHTML =
        '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>';
    }
    if (alignmentNoticeText) {
      const compactText =
        window.lyricsCore.formatLowConfidenceNotice(state.lastAlignmentQuality) ||
        "일부 싱크 확인 필요";
      alignmentNoticeText.textContent = compactText;
      const rangeDetail = window.lyricsCore.formatRangeDetail(state.lastAlignmentQuality?.unalignedRange);
      const unresolvedCount = Number(state.lastAlignmentQuality?.unresolvedIssueCount) || 0;
      alignmentNoticeText.title = rangeDetail
        ? `${unresolvedCount > 0 ? `${unresolvedCount}줄 ` : ""}싱크 확인 필요 (${rangeDetail})`
        : compactText;
    }
    if (noticeVocalRetryBtn) {
      noticeVocalRetryBtn.style.display = "none";
    }
    if (noticeEditPlainBtn) {
      noticeEditPlainBtn.textContent = "오류 줄 편집";
      noticeEditPlainBtn.style.display = "";
      noticeEditPlainBtn.disabled = false;
      noticeEditPlainBtn.classList.add("notice-action-primary");
    }
    if (noticeFallbackSttBtn) {
      noticeFallbackSttBtn.style.display = "none";
    }
    alignmentNoticeBanner.style.display = "flex";
    return;
  }

  if (isAlignSuggested) {
    activeNoticeMode = "align_suggested";
    alignmentNoticeBanner.className = "alignment-notice-banner notice-info";
    if (alignmentNoticeIcon) {
      alignmentNoticeIcon.innerHTML =
        '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>';
    }
    if (alignmentNoticeText) {
      alignmentNoticeText.textContent =
        "AI 전사가 완료되었습니다. 'AI 가사 보정'으로 공식 가사 텍스트에 맞춰 정확도를 높일 수 있습니다.";
    }
    if (noticeVocalRetryBtn) {
      noticeVocalRetryBtn.style.display = "none";
    }
    if (noticeEditPlainBtn) {
      noticeEditPlainBtn.textContent = "AI 가사 보정";
      noticeEditPlainBtn.style.display = "";
      noticeEditPlainBtn.disabled = false;
      noticeEditPlainBtn.classList.add("notice-action-primary");
    }
    if (noticeFallbackSttBtn) {
      noticeFallbackSttBtn.style.display = "none";
    }
    alignmentNoticeBanner.style.display = "flex";
    return;
  }

  if (isLrclibMissed) {
    activeNoticeMode = "lrclib_missed";
    alignmentNoticeBanner.className = "alignment-notice-banner notice-info";
    if (alignmentNoticeIcon) {
      alignmentNoticeIcon.innerHTML =
        '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>';
    }
    if (alignmentNoticeText) {
      alignmentNoticeText.textContent =
        "온라인 공식 가사를 찾지 못해 AI 전사로 가사를 생성했습니다. 가사 텍스트를 입력하면 싱크를 더 정확하게 맞출 수 있습니다.";
    }
    if (noticeVocalRetryBtn) {
      noticeVocalRetryBtn.style.display = "none";
    }
    if (noticeEditPlainBtn) {
      noticeEditPlainBtn.textContent = "가사 텍스트 직접 입력";
      noticeEditPlainBtn.style.display = "";
      noticeEditPlainBtn.disabled = false;
    }
    if (noticeFallbackSttBtn) {
      noticeFallbackSttBtn.style.display = "none";
    }
    alignmentNoticeBanner.style.display = "flex";
    return;
  }

  activeNoticeMode = null;
  alignmentNoticeBanner.style.display = "none";
}

function updateEditHeaderInfo(track) {
  if (editTrackTitle) {
    editTrackTitle.textContent = track ? resolveTrackMeta(track).title : "선택된 곡 없음";
  }
  if (editTrackArt && editTrackArtPlaceholder) {
    if (track?.albumArt) {
      editTrackArt.src = track.albumArt;
      editTrackArt.style.display = "block";
      editTrackArtPlaceholder.style.display = "none";
    } else {
      editTrackArt.src = "";
      editTrackArt.style.display = "none";
      editTrackArtPlaceholder.style.display = "flex";
    }
  }
}

function applyActiveTrackInfoUI(track) {
  if (!track) return;
  const { title, artist } = resolveTrackMeta(track);
  trackTitle.innerHTML = `<span>${escapeHtml(title)}</span>`;
  if (trackArtist) trackArtist.textContent = artist;
  updateTrackAlbumMeta(track);
  updateTitleMarquee();
  updatePlayerBarInfo(track);
  updateEditHeaderInfo(track);
  shellControls.updateMediaSessionMetadata(track);
}

function setTrackAlbumArtUI(track) {
  const hasArt = Boolean(track?.albumArt);
  if (albumArt) {
    albumArt.src = hasArt ? track.albumArt : "";
    albumArt.style.display = hasArt ? "block" : "none";
  }
  if (albumArtPlaceholder) {
    albumArtPlaceholder.style.display = hasArt ? "none" : "flex";
  }
  if (playerBarArt) {
    playerBarArt.src = hasArt ? track.albumArt : "";
    playerBarArt.style.display = hasArt ? "block" : "none";
  }
  if (playerBarPlaceholder) {
    playerBarPlaceholder.style.display = hasArt ? "none" : "flex";
  }
}

// -------------------------------------------------------------
// 모듈 인스턴스 초기화 및 콜백 바인딩
// -------------------------------------------------------------

const player = new PlayerController(state, {
  onTimeUpdate: (currentTime) => {
    lyricsViewer.updateActive(currentTime, player.isPlaying());
  },
  onStateChange: () => {
    lyricsViewer.updateActive(player.getCurrentTime(), player.isPlaying());
  },
  onEnded: () => trackController.handleEnded(),
  onAudioError: () => trackController.verifyCurrentTrackExists(),
  onPrev: () => trackController.handlePrev(),
  onNext: () => trackController.handleNext(),
  onShuffleChange: () => trackController.handleShuffleChange()
});

const playlist = new PlaylistManager(state, {
  onSelectTrack: (index) => {
    trackController.selectPlaylistItem(index);
  },
  onPlaylistChange: () => {
    updateAlignButtonState();
    updateDevBatchAlignBtnState();
    trackController.prefetchNextTrack();
  },
  onTrackMetadataUpdated: (updatedTrack) => {
    if (state.track === updatedTrack) {
      applyActiveTrackInfoUI(updatedTrack);
    }
  },
  onClearPlaylist: () => {
    trackController.clearScheduledTimers();
    state.alignSuggestedTrackKey = null;
    state.lastAlignmentQuality = null;
    state.syncReviewed = false;
    state.lrclibMissedTrackKey = null;
    state.alignmentNoticeDismissedTrackKey = null;
    state.missingTrackKey = null;
    state.lyricsSource = null;
    state.plainLyricsSource = null;
    state.history = [];
    state.forwardHistory = [];
    state.shuffleQueue = [];
    trackController.flushPendingLyricsSaves();
    lyricsJobManager.cancelActiveJob({ silent: true }).catch(() => {});
    lyricsJobManager.cancelDevBatchForcedAlign().catch(() => {});

    // 플레이리스트 전체 비우기 시의 동기화 처리
    player.setEnabled(false);
    player.loadTrack({ url: "" }, false);
    
    trackTitle.innerHTML = "<span>No track selected</span>";
    if (trackArtist) trackArtist.textContent = "-";
    updateTrackAlbumMeta(null);
    updateTitleMarquee();
    setTrackStatusText("곡을 추가해 재생을 시작하세요.");
    setTrackAlbumArtUI(null);
    
    updatePlayerBarInfo(null);
    updateEditHeaderInfo(null);
    updateTrackStatusBadge();
    updateAlignmentNotice();
    lyricsViewer.render();
    updateAlignButtonState();
    updateDevBatchAlignBtnState();
  }
});

const lyricsViewer = new LyricsViewer(state, {
  onSeek: (time) => {
    player.setCurrentTime(time);
    lyricsViewer.updateActive(time, player.isPlaying());
  },
  onOffsetChange: () => {
    lyricsJobManager.markTrackEdited(state.track?.cacheKey);
    trackController.persistLyricsSoon();
    lyricsViewer.updateActive(player.getCurrentTime(), player.isPlaying());
    updateDeleteCacheButtonState();
  },
  onLyricTextChange: () => {
    lyricsJobManager.markTrackEdited(state.track?.cacheKey);
    trackController.persistLyricsSoon();
    lyricsViewer.updateActive(player.getCurrentTime(), player.isPlaying());
    updateDeleteCacheButtonState();
  },
  onEditDone: async ({ hadLyricsOnEnter = false } = {}) => {
    lyricsJobManager.markTrackEdited(state.track?.cacheKey);
    if (!Array.isArray(state.lyrics) || state.lyrics.length === 0) {
      if (!hadLyricsOnEnter) {
        lyricsViewer.updateActive(player.getCurrentTime(), player.isPlaying());
        updateDeleteCacheButtonState();
        return;
      }
      const targetTrack = state.track;
      if (targetTrack?.cacheKey) {
        const deleteRequestRevision = lyricsJobManager.getTrackEditRevision(targetTrack.cacheKey);
        trackController.cancelPendingSaveForKey?.(targetTrack.cacheKey);
        const res = await window.lyricsPlayer.deleteTrackCache(targetTrack);
        if (state.track !== targetTrack) {
          if (res?.ok) {
            playlist.clearTrackLyricsStatus?.(targetTrack.cacheKey);
            playlist.renderLibraryTable?.();
          }
          return;
        }
        if (
          lyricsJobManager.getTrackEditRevision(targetTrack.cacheKey) !== deleteRequestRevision ||
          state.editMode ||
          (Array.isArray(state.lyrics) && state.lyrics.length > 0)
        ) {
          return;
        }
        if (res?.ok) {
          state.lyricsSource = null;
          state.syncOffset = 0;
          state.alignSuggestedTrackKey = null;
          state.lastAlignmentQuality = null;
          state.syncReviewed = false;
          state.lrclibMissedTrackKey = null;
          state.alignmentNoticeDismissedTrackKey = null;
          lyricsViewer.setOffset(0, { silent: true });
          lyricsViewer.render();
          setTrackStatusText("가사 캐시 삭제됨 · 가사를 다시 생성할 수 있습니다.");
          updateTrackStatusBadge();
          updateAlignmentNotice();
          updateActionButtonsState();
          updateDeleteCacheButtonState();
          playlist.clearTrackLyricsStatus?.(targetTrack.cacheKey);
          playlist.renderLibraryTable?.();
          lyricsViewer.updateActive(player.getCurrentTime(), player.isPlaying());
          return;
        }
        setTrackStatusText(`가사 캐시 삭제 실패: ${res?.error || "알 수 없는 오류"}`);
        return;
      }
      lyricsViewer.updateActive(player.getCurrentTime(), player.isPlaying());
      updateDeleteCacheButtonState();
      return;
    }

    if (state.lyricsSource === window.lyricsCore.LYRICS_SOURCE.FORCED_ALIGN) {
      if (state.syncReviewed) {
        state.lastAlignmentQuality = null;
        trackController.persistLyricsImmediately({ syncReviewed: true });
      } else {
        const issueSummary = window.lyricsCore.summarizeForcedAlignmentIssues(
          state.lyrics,
          state.lyricsSource,
          false
        );
        if (!issueSummary.hasIssues) {
          state.syncReviewed = true;
          state.lastAlignmentQuality = null;
          trackController.persistLyricsImmediately({ syncReviewed: true });
        } else {
          state.syncReviewed = false;
          state.lastAlignmentQuality = issueSummary.quality;
          trackController.persistLyricsImmediately({ syncReviewed: false });
        }
      }
      updateTrackStatusBadge();
      updateAlignmentNotice();
      updateActionButtonsState();
      playlist.renderLibraryTable?.();
    } else {
      trackController.persistLyricsImmediately();
    }
    lyricsViewer.updateActive(player.getCurrentTime(), player.isPlaying());
    updateDeleteCacheButtonState();
  },
  onGetCurrentTime: () => {
    return player.getCurrentTime();
  },
  onToggleEditView: (isEdit) => {
    shellControls.switchView(isEdit ? "lyrics-edit" : "now-playing");
  }
});

const settingsView = new SettingsView(state, {
  onSave: (savedSettings) => {
    const engineText = savedSettings.sttEngine === "gemini" ? `Gemini API (${savedSettings.geminiModel || "gemini-3.5-flash-lite"})` : `로컬 Whisper (${savedSettings.model})`;
    setTrackStatusText(`설정 저장됨 · 엔진: ${engineText}, 언어: ${savedSettings.language || "자동 감지"}`);
    updateActionButtonsState();

    if (state.settings.autoAnalyzeMode !== "off" && state.track && state.lyrics.length === 0 && !state.isTranscribing) {
      lyricsJobManager.handleAnalyzeClick({ isAuto: true, expectedTrackKey: state.track.cacheKey });
    }
  },
  onVocalModelStatusChange: (status) => {
    state.vocalModelInstalled = Boolean(status?.installed);
    updateVocalIsolationChipUI();
  }
});

const lyricsJobManager = new LyricsJobManager(state, player, lyricsViewer, settingsView, {
  persistLyricsSoon: (payload) => trackController.persistLyricsSoon(payload),
  persistLyricsImmediately: (payload) => trackController.persistLyricsImmediately(payload),
  updateAlignButtonState,
  updateAnalyzeButtonState,
  updateVocalIsolationChipUI,
  updateTrackStatusBadge,
  updateDeleteCacheButtonState,
  updateAlignmentNotice
});

const embedManager = new EmbedManager(state, trackStatus, updateAlignButtonState, () => {
  updateTrackStatusBadge();
  updateActionButtonsState();
  updateAlignmentNotice();
});

const plainLyricsModal = new window.PlainLyricsModal(state, {
  persistLyricsImmediately: (payload) => trackController.persistLyricsImmediately(payload),
  updateTrackStatusBadge,
  updateActionButtonsState,
  updateAlignmentNotice,
  updateDeleteCacheButtonState,
  renderLyrics: () => {
    lyricsViewer.setOffset(state.syncOffset);
    lyricsViewer.render();
    lyricsViewer.updateActive(player.getCurrentTime(), player.isPlaying());
  },
  runForcedAlignment: (expectedTrackKey) =>
    lyricsJobManager.handleAnalyzeClick({ isAuto: false, expectedTrackKey }),
  setTrackStatusText: (text) => {
    setTrackStatusText(text);
  },
  onEmbeddedSuccess: () => {
    embedManager.updateHighlight(true);
  }
});

if (noticeVocalRetryBtn) {
  noticeVocalRetryBtn.addEventListener("click", async () => {
    if (!state.vocalModelInstalled || state.isTranscribing) return;
    const expectedTrackKey = state.track?.cacheKey || null;
    if (!state.settings?.vocalIsolation) {
      state.settings = { ...(state.settings || {}), vocalIsolation: true };
      const settingsSelect = document.querySelector("#settingVocalIsolation");
      if (settingsSelect) {
        settingsSelect.value = "on";
      }
      updateVocalIsolationChipUI();
      try {
        const saved = await window.lyricsPlayer.saveSettings(state.settings);
        if (saved) {
          state.settings = saved;
          updateVocalIsolationChipUI();
        }
      } catch (err) {
        console.error("[App] Failed to enable vocalIsolation setting:", err);
      }
    }
    lyricsJobManager.handleAnalyzeClick({ isAuto: false, expectedTrackKey });
  });
}
if (noticeEditPlainBtn) {
  noticeEditPlainBtn.addEventListener("click", () => {
    if (activeNoticeMode === "missing_file") {
      trackController.relocateCurrentTrack();
    } else if (activeNoticeMode === "minor_issues") {
      lyricsViewer.toggleEditMode(true);
      lyricsViewer.jumpToNextIssueLine({ includeCurrent: true });
    } else if (activeNoticeMode === "align_suggested") {
      lyricsJobManager.handleAlignClick();
    } else {
      plainLyricsModal.open();
    }
  });
}
if (noticeFallbackSttBtn) {
  noticeFallbackSttBtn.addEventListener("click", () => {
    if (activeNoticeMode === "missing_file") {
      if (state.currentIndex >= 0) {
        playlist.removeTrack(state.currentIndex);
      }
    } else {
      const hasGeminiKey = Boolean((state.settings?.geminiApiKey || "").trim());
      lyricsJobManager.handleAnalyzeClick({
        isAuto: false,
        skipForcedAlign: true,
        autoAlignAfterFallback: hasGeminiKey
      });
    }
  });
}
if (dismissAlignmentNoticeBtn) {
  dismissAlignmentNoticeBtn.addEventListener("click", () => {
    state.alignmentNoticeDismissedTrackKey = state.track?.cacheKey || null;
    updateAlignmentNotice();
  });
}

const isDevMode = Boolean(window.lyricsPlayer?.isDevMode);

function updateDevBatchAlignBtnState() {
  if (!devBatchAlignBtn) return;
  if (!isDevMode) {
    devBatchAlignBtn.style.display = "none";
    devBatchAlignBtn.disabled = true;
    return;
  }
  devBatchAlignBtn.style.display = "";
  devBatchAlignBtn.disabled = !state.isDevBatchAligning && state.playlist.length === 0;
}

if (devBatchAlignBtn) {
  devBatchAlignBtn.addEventListener("click", () => {
    if (!isDevMode) return;
    if (lyricsJobManager.devBatchActive) {
      devBatchAlignBtn.disabled = true;
      devBatchAlignBtn.textContent = "[DEV] 중지 중…";
      lyricsJobManager.cancelDevBatchForcedAlign();
      return;
    }
    lyricsJobManager.runDevBatchForcedAlign(state.playlist, {
      onTrackStart: ({ index, total, title }) => {
        devBatchAlignBtn.textContent = `[DEV] 일괄 중지 (${index + 1}/${total})`;
        devBatchAlignBtn.classList.add("danger");
        devBatchAlignBtn.disabled = false;
        if (devBatchAlignBar && devBatchAlignText) {
          devBatchAlignText.textContent = `[DEV] ${index + 1}/${total} 싱크 맞추는 중 · ${title}`;
          devBatchAlignBar.style.display = "flex";
        }
      },
      onTrackProgress: ({ index, total, title, action }) => {
        if (devBatchAlignBar && devBatchAlignText && action?.label) {
          const pct = Math.round(Math.min(Math.max(action.percent || 0, 0), 1) * 100);
          const pctText = pct > 0 && pct < 100 ? ` (${pct}%)` : "";
          devBatchAlignText.textContent = `[DEV] ${index + 1}/${total} ${action.label}${pctText} · ${title}`;
        }
      },
      onTrackComplete: () => {
        playlist.refreshLibraryLyricsStatuses?.();
      },
      onFinish: (summary) => {
        devBatchAlignBtn.textContent = "[DEV] 전곡 싱크 맞추기";
        devBatchAlignBtn.classList.remove("danger");
        updateDevBatchAlignBtnState();
        if (devBatchAlignBar && devBatchAlignText) {
          const stateLabel = summary.cancelled ? "중단" : "완료";
          devBatchAlignText.textContent = `[DEV] 전곡 싱크 맞추기 ${stateLabel} — 성공 ${summary.synced} · 확인 필요 ${summary.lowConfidence} · 건너뜀 ${summary.skipped} · 실패 ${summary.failed}`;
          devBatchAlignBar.style.display = "flex";
        }
        playlist.refreshLibraryLyricsStatuses?.();
        if (Array.isArray(summary.rows) && summary.rows.length > 0 && typeof console.table === "function") {
          console.table(summary.rows);
        }
      }
    });
  });
}

if (devBatchAlignCloseBtn && devBatchAlignBar) {
  devBatchAlignCloseBtn.addEventListener("click", () => {
    devBatchAlignBar.style.display = "none";
  });
}

updateDevBatchAlignBtnState();

const onboardingManager = new OnboardingManager(state, {
  onFinish: () => {
    settingsView.syncFromState?.();
    updateActionButtonsState();
  }
});

const shellControls = new ShellControls({
  state,
  player,
  lyricsViewer,
  playlist,
  callbacks: {
    onEnterEditView: () => updateEditHeaderInfo(state.track),
    onSaveEdit: () => trackController.persistLyricsImmediately()
  }
});
shellControls.init();

const trackController = new TrackController({
  state,
  player,
  playlist,
  lyricsViewer,
  lyricsJobManager,
  embedManager,
  callbacks: {
    applyActiveTrackInfoUI,
    updateTrackStatusBadge,
    setTrackAlbumArtUI,
    onAlbumArtLoaded: (track) => {
      setTrackAlbumArtUI(track);
      updateEditHeaderInfo(track);
      playlist.render();
    },
    setControlsEnabled,
    setTrackStatusText: (text) => {
      setTrackStatusText(text);
    },
    updateActionButtonsState,
    updateDeleteCacheButtonState,
    updateAlignmentNotice,
    scrollToActivePlaylistItem: () => {
      const activeItem = playlistList?.querySelector(".playlist-item.active");
      if (activeItem) {
        activeItem.scrollIntoView({ block: "nearest", behavior: "smooth" });
      }
    }
  }
});

let marqueeTimer = null;

function updateTitleMarquee() {
  clearTimeout(marqueeTimer);
  trackTitle.classList.remove("marquee-active");
  trackTitle.style.removeProperty("--marquee-dist");

  const span = trackTitle.querySelector("span");
  if (!span) return;

  marqueeTimer = setTimeout(() => {
    const containerWidth = trackTitle.clientWidth;
    const textWidth = span.scrollWidth;
    if (textWidth > containerWidth) {
      const dist = containerWidth - textWidth - 8;
      trackTitle.style.setProperty("--marquee-dist", `${dist}px`);
      trackTitle.classList.add("marquee-active");
    }
  }, 50);
}

window.addEventListener("resize", updateTitleMarquee);

function updateDeleteCacheButtonState() {
  const hasCacheToClear = !!(state.track && state.lyrics && state.lyrics.length > 0);
  if (deleteCacheButton) {
    deleteCacheButton.style.display = hasCacheToClear ? "" : "none";
  }
  if (menuCacheDivider) {
    menuCacheDivider.style.display = hasCacheToClear ? "" : "none";
  }
  if (menuDeleteCacheBtn) {
    menuDeleteCacheBtn.style.display = hasCacheToClear ? "" : "none";
  }
}

async function handleDeleteCurrentTrackCache() {
  if (!state.track || state.isTranscribing) return;
  const targetTrack = state.track;
  if (!confirm(`'${targetTrack.title}' 곡의 저장된 가사 캐시를 삭제하시겠습니까?`)) {
    return;
  }
  trackController.cancelPendingSaveForKey?.(targetTrack.cacheKey);
  const res = await window.lyricsPlayer.deleteTrackCache(targetTrack);
  if (state.track !== targetTrack) {
    if (res?.ok && targetTrack.cacheKey) {
      playlist.clearTrackLyricsStatus?.(targetTrack.cacheKey);
      playlist.renderLibraryTable?.();
    }
    return;
  }
  if (res?.ok) {
    state.lyrics = [];
    state.lyricsSource = null;
    state.syncOffset = 0;
    state.alignSuggestedTrackKey = null;
    state.lastAlignmentQuality = null;
    state.syncReviewed = false;
    state.lrclibMissedTrackKey = null;
    state.alignmentNoticeDismissedTrackKey = null;
    lyricsViewer.setOffset(0, { silent: true });
    lyricsViewer.render();
    setTrackStatusText("가사 캐시 삭제됨 · 가사를 다시 생성할 수 있습니다.");
    updateTrackStatusBadge();
    updateActionButtonsState();
    updateAlignmentNotice();
    updateDeleteCacheButtonState();
    playlist.clearTrackLyricsStatus?.(targetTrack.cacheKey);
    playlist.renderLibraryTable?.();
  } else {
    alert(`캐시 삭제 실패: ${res?.error || "알 수 없는 오류"}`);
  }
}

if (deleteCacheButton) {
  deleteCacheButton.addEventListener("click", handleDeleteCurrentTrackCache);
}

let currentMainCtaAction = "analyze";

function closeMainAiMoreMenu() {
  if (mainAiMoreMenu) {
    mainAiMoreMenu.classList.remove("show");
  }
  if (mainAiMoreBtn) {
    mainAiMoreBtn.setAttribute("aria-expanded", "false");
  }
}

if (mainPrimaryCtaBtn) {
  mainPrimaryCtaBtn.addEventListener("click", () => {
    closeMainAiMoreMenu();
    switch (currentMainCtaAction) {
      case "relocate":
        trackController.relocateCurrentTrack();
        break;
      case "plain_modal":
        plainLyricsModal.open();
        break;
      case "align":
        lyricsJobManager.handleAlignClick();
        break;
      case "analyze":
        lyricsJobManager.handleAnalyzeClick();
        break;
      default:
        break;
    }
  });
}

if (mainAiMoreBtn && mainAiMoreMenu) {
  mainAiMoreBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const isOpen = mainAiMoreMenu.classList.toggle("show");
    mainAiMoreBtn.setAttribute("aria-expanded", String(isOpen));
  });

  document.addEventListener("click", (e) => {
    if (!e.target?.closest?.("#mainAiMoreWrap")) {
      closeMainAiMoreMenu();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeMainAiMoreMenu();
    }
  });

  mainAiMoreMenu.addEventListener("click", () => {
    closeMainAiMoreMenu();
  });
}

if (menuPlainLyricsBtn) {
  menuPlainLyricsBtn.addEventListener("click", () => plainLyricsModal.open());
}
if (menuReanalyzeBtn) {
  menuReanalyzeBtn.addEventListener("click", () => lyricsJobManager.handleAnalyzeClick());
}
if (menuFallbackSttBtn) {
  menuFallbackSttBtn.addEventListener("click", () => {
    lyricsJobManager.handleAnalyzeClick({ isAuto: false, skipForcedAlign: true });
  });
}
if (menuFallbackSttAlignBtn) {
  menuFallbackSttAlignBtn.addEventListener("click", () => {
    lyricsJobManager.handleAnalyzeClick({
      isAuto: false,
      skipForcedAlign: true,
      autoAlignAfterFallback: true
    });
  });
}
if (menuDeleteCacheBtn) {
  menuDeleteCacheBtn.addEventListener("click", handleDeleteCurrentTrackCache);
}

function getMenuStateOptions() {
  return {
    hasTrack: Boolean(state.track),
    isTranscribing: Boolean(state.isTranscribing),
    sttEngine: state.settings?.sttEngine || "whisper",
    hasGeminiKey: Boolean((state.settings?.geminiApiKey || "").trim()),
    lyricsCount: Array.isArray(state.lyrics) ? state.lyrics.length : 0,
    lyricsSource: state.lyricsSource,
    plainLyricsCount: Array.isArray(state.embeddedLyricsLines) ? state.embeddedLyricsLines.length : 0,
    alignSuggested: state.alignSuggestedTrackKey === state.track?.cacheKey
  };
}

function updateAnalyzeButtonState() {
  const menuOptions = getMenuStateOptions();
  const { analyze } = window.lyricsCore.describeAnalysisButtonsState(menuOptions);
  const menuState = window.lyricsCore.describeMoreMenuState(menuOptions);
  if (analyzeButton) {
    analyzeButton.classList.toggle("reanalyze-state", analyze.reanalyze);
    analyzeButton.textContent = analyze.label;
    analyzeButton.title = analyze.title;
  }

  const cta = window.lyricsCore.describeMainCtaState({
    ...menuOptions,
    isFileMissing: isCurrentTrackMissing(),
    isLowConfidence: Boolean(
      state.lastAlignmentQuality?.isLowConfidence &&
      (state.lastAlignmentQuality?.severity || "major") === "major"
    )
  });
  currentMainCtaAction = cta.action;

  if (state.isTranscribing) {
    closeMainAiMoreMenu();
    if (mainAnalysisActions) mainAnalysisActions.style.display = "";
    if (mainPrimaryCtaBtn) mainPrimaryCtaBtn.style.display = "none";
    if (mainPlainLyricsButton) mainPlainLyricsButton.style.display = "none";
    if (mainAiMoreWrap) mainAiMoreWrap.style.display = "none";
  } else {
    const showActionsRow = Boolean(cta.showPrimaryBtn || cta.showInlinePlainBtn);
    if (mainAnalysisActions) {
      mainAnalysisActions.style.display = showActionsRow ? "" : "none";
    }
    if (mainPrimaryCtaBtn) {
      mainPrimaryCtaBtn.style.display = cta.showPrimaryBtn ? "" : "none";
      mainPrimaryCtaBtn.className = `edit-btn main-action-btn cta-${cta.tone}`;
      mainPrimaryCtaBtn.textContent = cta.label;
      mainPrimaryCtaBtn.title = cta.title;
      mainPrimaryCtaBtn.disabled = Boolean(cta.disabled);
    }
    if (mainPlainLyricsButton) {
      mainPlainLyricsButton.style.display = cta.showInlinePlainBtn ? "" : "none";
      mainPlainLyricsButton.disabled = !state.track;
    }
    if (mainAiMoreWrap) {
      mainAiMoreWrap.style.display = cta.showMoreBtn ? "" : "none";
    }
    if (mainAiMoreBtn) {
      mainAiMoreBtn.disabled = !state.track;
      mainAiMoreBtn.classList.toggle("quiet", Boolean(cta.quietMoreBtn));
    }
  }

  if (menuReanalyzeBtn) {
    menuReanalyzeBtn.textContent = menuState.reanalyze.label;
    menuReanalyzeBtn.title = menuState.reanalyze.title;
    menuReanalyzeBtn.disabled = menuState.reanalyze.disabled;
  }
  if (menuFallbackSttBtn) {
    menuFallbackSttBtn.style.display = menuState.fallbackStt.show ? "" : "none";
    menuFallbackSttBtn.textContent = menuState.fallbackStt.label;
    menuFallbackSttBtn.title = menuState.fallbackStt.title;
    menuFallbackSttBtn.disabled = menuState.fallbackStt.disabled;
  }
  if (menuFallbackSttAlignBtn) {
    menuFallbackSttAlignBtn.style.display = menuState.fallbackSttAlign.show ? "" : "none";
    menuFallbackSttAlignBtn.textContent = menuState.fallbackSttAlign.label;
    menuFallbackSttAlignBtn.title = menuState.fallbackSttAlign.title;
    menuFallbackSttAlignBtn.disabled = menuState.fallbackSttAlign.disabled;
  }
  if (menuPlainLyricsBtn) {
    menuPlainLyricsBtn.disabled = menuState.plainLyrics.disabled;
  }
}

function updateAlignButtonState() {
  const menuOptions = getMenuStateOptions();
  const { align } = window.lyricsCore.describeAnalysisButtonsState(menuOptions);
  const { align: menuAlign } = window.lyricsCore.describeMoreMenuState(menuOptions);
  if (alignButton) {
    alignButton.style.display = align.show ? "" : "none";
    alignButton.classList.toggle("realign-state", align.realign);
    alignButton.classList.toggle("align-suggested", align.suggested);
    alignButton.disabled = align.disabled;
    alignButton.title = align.title;
    alignButton.textContent = align.label;
  }
  if (mainAlignButton) {
    mainAlignButton.style.display = menuAlign.show ? "" : "none";
    mainAlignButton.disabled = menuAlign.disabled;
    mainAlignButton.title = menuAlign.title;
    mainAlignButton.textContent = menuAlign.label;
  }
}

function updateActionButtonsState() {
  updateAnalyzeButtonState();
  updateAlignButtonState();
  updateVocalIsolationChipUI();
  plainLyricsModal.setEnabled(Boolean(state.track) && !state.isTranscribing);
}

function updateVocalIsolationChipUI() {
  const show = state.settings?.sttEngine !== "gemini" && Boolean(state.vocalModelInstalled);
  const enabled = Boolean(state.settings?.vocalIsolation);
  const labelText = enabled ? "보컬 분리: ON" : "보컬 분리: OFF";

  if (menuVocalDivider) {
    menuVocalDivider.style.display = show ? "" : "none";
  }
  if (mainVocalIsolationToggle) {
    mainVocalIsolationToggle.style.display = show ? "" : "none";
    mainVocalIsolationToggle.classList.toggle("active", enabled);
    mainVocalIsolationToggle.setAttribute("aria-pressed", String(enabled));
    mainVocalIsolationToggle.disabled = Boolean(state.isTranscribing);
    const labelEl = mainVocalIsolationToggle.querySelector(".vocal-chip-label");
    if (labelEl) labelEl.textContent = labelText;
  }
  if (editVocalIsolationToggle) {
    editVocalIsolationToggle.style.display = show ? "inline-flex" : "none";
    editVocalIsolationToggle.classList.toggle("active", enabled);
    editVocalIsolationToggle.setAttribute("aria-pressed", String(enabled));
    editVocalIsolationToggle.disabled = Boolean(state.isTranscribing);
    const labelEl = editVocalIsolationToggle.querySelector(".vocal-chip-label");
    if (labelEl) labelEl.textContent = labelText;
  }
}

async function handleVocalIsolationChipToggle() {
  if (!state.vocalModelInstalled || state.isTranscribing) return;
  const nextVal = !state.settings?.vocalIsolation;
  state.settings = { ...(state.settings || {}), vocalIsolation: nextVal };
  const settingsSelect = document.querySelector("#settingVocalIsolation");
  if (settingsSelect) {
    settingsSelect.value = nextVal ? "on" : "off";
  }
  updateVocalIsolationChipUI();
  try {
    const saved = await window.lyricsPlayer.saveSettings(state.settings);
    if (saved) {
      state.settings = saved;
      updateVocalIsolationChipUI();
    }
  } catch (err) {
    console.error("[App] Failed to persist vocalIsolation setting:", err);
  }
}

[mainVocalIsolationToggle, editVocalIsolationToggle].forEach((chip) => {
  if (chip) chip.addEventListener("click", handleVocalIsolationChipToggle);
});

function setControlsEnabled(enabled) {
  player.setEnabled(enabled);
  playlist.setEnabled(enabled);
  lyricsViewer.setEnabled(enabled);

  if (analyzeButton) analyzeButton.disabled = !enabled;
  if (mainPrimaryCtaBtn) mainPrimaryCtaBtn.disabled = !enabled;
  shellControls.setFloatingEnabled(enabled);
  syncBackButton.disabled = !enabled;
  syncFineBackButton.disabled = !enabled;
  syncFineForwardButton.disabled = !enabled;
  syncForwardButton.disabled = !enabled;
  resetSyncButton.disabled = !enabled;
  exportLrcButton.disabled = !enabled;
  exportVttButton.disabled = !enabled;
  embedManager.setEnabled(enabled);
  plainLyricsModal.setEnabled(enabled);

  updateActionButtonsState();
}

// showProgress, hideProgress, align, analyze, cancel 관련 로직은 LyricsJobManager가 관리하고,
// 전역 단축키, MediaSession, 뷰/드로어 전환, 플로팅 버튼 및 윈도우 제어는 ShellControls가 관리합니다.

syncBackButton.addEventListener("click", () => {
  lyricsViewer.setOffset(state.syncOffset - 0.5);
});

syncFineBackButton.addEventListener("click", () => {
  lyricsViewer.setOffset(state.syncOffset - 0.1);
});

syncFineForwardButton.addEventListener("click", () => {
  lyricsViewer.setOffset(state.syncOffset + 0.1);
});

syncForwardButton.addEventListener("click", () => {
  lyricsViewer.setOffset(state.syncOffset + 0.5);
});

resetSyncButton.addEventListener("click", () => {
  lyricsViewer.setOffset(0);
});

async function exportLyrics(format) {
  const result = await window.lyricsPlayer.exportLyrics({
    format,
    lyrics: state.lyrics,
    syncOffset: state.syncOffset,
    trackPath: state.track?.path || "",
    trackFileName: state.track?.fileName || "",
    trackTitle: state.track?.title || "lyrics"
  });

  if (result?.ok) {
    setTrackStatusText(`${format.toUpperCase()} 가사 내보내기 완료`);
  } else if (!result?.cancelled) {
    setTrackStatusText("내보낼 가사가 없습니다.");
  }
}

exportLrcButton.addEventListener("click", () => {
  exportLyrics("lrc");
});

exportVttButton.addEventListener("click", () => {
  exportLyrics("vtt");
});

// -------------------------------------------------------------
// App Initialization
// -------------------------------------------------------------

(async () => {
  shellControls.initMediaSession();

  // 초기 테마 즉시 적용 (깜빡임 방지)
  document.documentElement.dataset.theme = localStorage.getItem("theme") || "lyra";

  // Restore shuffle & repeat state
  const savedShuffle = localStorage.getItem("shuffle") === "true";
  state.shuffle = savedShuffle;
  const shuffleButton = document.querySelector("#shuffleButton");
  if (shuffleButton) {
    shuffleButton.title = `셔플: ${state.shuffle ? "ON" : "OFF"}`;
    shuffleButton.classList.toggle("active", state.shuffle);
  }
  state.repeatMode = localStorage.getItem("repeat_mode") || "all";
  player.updateRepeatUI();

  // Restore playlist from localStorage
  try {
    const rawPlaylist = localStorage.getItem("playlist");
    if (rawPlaylist) {
      const parsed = JSON.parse(rawPlaylist);
      if (Array.isArray(parsed) && parsed.length > 0) {
        state.playlist = parsed.map((track, idx) => {
          if (track.originalOrder === undefined) {
            track.originalOrder = idx;
          }
          return track;
        });
        playlist.render();
        playlist.refreshLibraryLyricsStatuses?.();
        
        trackTitle.innerHTML = "<span>Loading playlist…</span>";
        setTrackStatusText("플레이어 상태 복원 중…");
      }
    }
  } catch (e) {
    console.error("Failed to load playlist cache", e);
  }

  // Load configuration from API
  const [loaded, dataPath] = await Promise.all([
    window.lyricsPlayer.loadSettings(),
    window.lyricsPlayer.getAppDataPath(),
  ]);
  
  state.settings = loaded;
  settingsView.bindConfigValues(loaded, dataPath);
  setControlsEnabled(false);

  // Load last active track
  if (state.playlist.length > 0) {
    let lastIndex = parseInt(localStorage.getItem("playlist_index") || "0", 10);
    if (!Number.isInteger(lastIndex) || lastIndex < 0 || lastIndex >= state.playlist.length) {
      lastIndex = 0;
    }
    await trackController.selectPlaylistItem(lastIndex, false);
  }
  
  // Restore floating visibility
  const savedFloating = localStorage.getItem("floating_visible") === "true";
  if (savedFloating) {
    state.floatingVisible = true;
    const visible = await window.lyricsPlayer.toggleFloating(true);
    state.floatingVisible = visible;
    shellControls.updateFloatingButtonUI(visible);
    lyricsViewer.updateActive(player.getCurrentTime(), player.isPlaying());
  }

  updateAlignButtonState();
  updateDevBatchAlignBtnState();

  // 첫 실행 시 온보딩 모달 표시
  if (!loaded.firstRunCompleted) {
    setTimeout(() => {
      onboardingManager.show();
    }, 400);
  }
})();
