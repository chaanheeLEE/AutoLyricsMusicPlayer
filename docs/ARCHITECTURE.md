# ALP 아키텍처 개요

에이전트·기여자가 코드를 매번 처음부터 읽지 않도록 **코드에서 확인된 구조만** 요약한 문서입니다. 세부 동작은 코드가 기준이며, 코드와 다르면 이 문서를 갱신하십시오. 규칙은 [AGENTS.md](../AGENTS.md)를 따릅니다.

## 1. 프로세스 구성
```text
Renderer (index.html / floating.html, Vanilla JS, <script> 순서 전역 공유)
   │  window.lyricsPlayer.* (preload.js · contextBridge)
   ▼
Main (main.js → core/ipc-router.js → ipc/*.js 핸들러)
   ├─ helpers/  cache-manager · settings-manager · media-helper · download-helper · lyrics-aligner
   └─ services/ transcription-worker → Python 사이드카(transcribe.py / forced_aligner.py / vocal_separator.py)
                gemini-service · lyrics-sources · lyrics-tagger · lyrics-scraper · *-manager(모델·CUDA·보컬)
공유: src/shared/lyrics-core.js (UMD, Renderer·Node 테스트 공용)
```
- Renderer는 Node 권한이 없으며(`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`) Main과는 preload가 노출한 `window.lyricsPlayer` API로만 통신합니다.
- Renderer HTML(`index.html`, `floating.html`)은 외부 CDN·폰트를 허용하지 않는 로컬 CSP(`default-src 'self'`, `style-src 'self' 'unsafe-inline'`, `font-src 'self' data:`)를 적용하며, `window-manager.js`가 `will-navigate`/`setWindowOpenHandler`로 외부 탐색을 차단합니다.
- 앱 종료 시(`before-quit`) `main.js`가 `shutdownAll()`로 활성 사이드카·다운로드·전사 워커를 일괄 정리합니다.

## 2. IPC 채널 맵
채널명의 단일 출처는 [src/main/ipc/channels.js](../src/main/ipc/channels.js)의 `IPC_CHANNELS`입니다. preload는 문자열 리터럴을 쓰며, `test/ipc-router.test.js`가 둘의 정합성을 검증합니다.

| 도메인 | 접두어 | 핸들러 |
| :--- | :--- | :--- |
| 트랙·미디어 | `track:*` | `track-ipc.js` |
| 가사 캐시·내보내기·태그 내장 | `lyrics-cache:*`, `lyrics:export`, `lyrics:embed-to-file` | `lyrics-ipc.js` |
| 전사·정렬 | `transcription:start/cancel/progress`, `lyrics:align` | `transcription-ipc.js` |
| 모델·CUDA·보컬 분리 | `models:*`, `cuda:*`, `vocal-model:*` (각 `download-progress` 이벤트) | `models-ipc.js` |
| 창·플로팅·설정·재생 | `floating:*`, `window:*`, `settings:*`, `playback:command`, `cache:clear`, `app:get-data-path` | `window-settings-ipc.js` |

- 핸들러 반환은 `{ ok: true, … }` / `{ ok: false, error | cancelled }` 형태가 기존 관례입니다.
- 진행 이벤트(`transcription:progress` 등)는 `stage`, `percent` 등 필드를 Renderer가 소비하므로 필드 변경 시 소비 측을 함께 확인합니다.

## 3. 가사 파이프라인 (개요)
1. **소스 탐색**: `lyrics-sources.js`의 `loadLyricsFromSources` — 내장 가사(`embedded_lrc`/`embedded_plain`, `ffmpeg -f ffmetadata` 기반), 외부 `.lrc`/평문 파일. 설정 `lrclibPreLookup`이 켜지면 LRCLIB 선조회(`lrclib`, `lrclib_cached`).
2. **음성 인식(AI 전사)**: `transcription:start` — 기본은 로컬 Whisper(`transcription-worker.js` → `transcribe.py`, 개발 모드에서 불가하면 `bin/win32/transcribe.exe` 폴백). `sttEngine: "gemini"`를 선택한 경우에만 `gemini-service.js`로 외부 전송. 선택적 보컬 분리(`vocalIsolation`).
3. **정렬(가사 싱크 맞추기)**: 기본은 로컬 `forced_aligner.py`(DTW). Gemini 보조 정렬은 `lyrics-aligner.js` 후처리를 거칩니다.
4. **저장·표시**: `cache-manager.js`가 `<cacheKey>.json`으로 저장하고 RAM 캐시를 둡니다. 출처는 `LYRICS_SOURCE`(`embedded_lrc`, `embedded_plain`, `user_plain`, `whisper`, `forced_align`, `gemini_align`, `lrclib`, `lrclib_cached` …)로 기록됩니다.
5. UI 상태(배지·버튼·CTA), 강제 정렬 줄별 오류 요약(`summarizeForcedAlignmentIssues` — 2단계 심각도 `minor` `?` / `major` `!`), 가사 편집 순수 연산, 기본 단축키(`DEFAULT_SHORTCUTS`)는 `lyrics-core.js`에서 일원화합니다. 강제 정렬 오류 줄은 편집기에서 시각 수정·확인 완료(`syncResolved: true`)·삭제로 추적되며, 미해결 줄이 0개일 때만 저장 시 `syncReviewed: true` 및 라이브러리 `Y` 상태로 승격됩니다(편집 진입 시 기존 싱크 가사가 있었고 모든 줄을 삭제해 0줄로 저장하면 `deleteTrackCache`로 캐시 JSON을 삭제합니다. 단, 메모리에 남은 가사 텍스트 배지 표시나 곡 재선택 시 음원 내장/외부 가사 재로드는 별도입니다).

### Renderer 작업 관리 (곡 전환·분석 작업의 경합 방어)
- **`track-controller.js`**: 곡 선택마다 `trackSelectionSeq`를 증가시키고, `await` 이후 `selectionSeq !== this.trackSelectionSeq || this.state.track !== track`이면 결과를 버립니다. `autoAnalyzeMode !== "off"`이면 `scheduleAutoAnalyze`가 타이머(`autoAnalyzeTimer`) 후 같은 가드를 다시 확인하고 `lyricsJobManager.handleAnalyzeClick({ isAuto: true, expectedTrackKey })`를 호출합니다. 이전 작업의 취소(`cancelPromise`)를 기다린 뒤 시작합니다.
- **`lyrics-job-manager.js` (`LyricsJobManager`)**:
  - 작업 시작마다 `jobId = ++jobSeq`, `activeJobId`, `activeTrackKey`를 설정하고 `startTranscription(track, { …settings, jobId, … })`로 Main에 전달합니다.
  - DEV 일괄 정렬은 `devBatchJobId` / `devBatchProgressCallback`으로 `activeJobId`와 격리되며, 편집 모드(`editMode`) 중인 활성 곡은 백그라운드 결과가 화면 상태·디스크 캐시를 덮어쓰지 않도록 보호합니다.
  - 진행 이벤트는 `isProgressMessageForJob`이 `jobId`가 다르면 무시합니다(`jobId`가 없는 이벤트는 허용).
  - 완료 시 `_isCurrentJob(jobId, trackKey)`가 거짓이면(곡 전환·취소) 화면 상태를 건드리지 않고 `_saveBackgroundResult`로 **원곡 캐시만 저장**합니다. `_finishJobIfCurrent(jobId)`는 현재 작업일 때만 활성 상태를 해제합니다.
  - `resolveSyncPlan`이 모드를 결정합니다: `gemini`(`sttEngine: "gemini"`) / `whisper`(`skipForcedAlign`) / `forced_align`(보유·평문 가사 있음 → 로컬 강제 정렬) / `whisper_or_prelookup`(가사 없음 → `lrclibPreLookup` 허용 시 LRCLIB 선조회 후 Whisper).
  - 결과 출처(`lyricsSource`)는 `result.source` 우선, 없으면 모드로 추정(`gemini`/`forced_align`/`whisper`)합니다. `forced_align`이면 `summarizeForcedAlignmentIssues`로 심각도(`minor` `?` / `major` `!`)와 정확도 확인 필요 여부를 판단합니다.
  - 전사 후 Gemini 보정(`_runAlignment`)은 ① `skipForcedAlign`인데 `autoAlignAfterFallback`+API 키, 또는 ② 자동 분석(`isAuto`)에서 `autoAnalyzeMode === "align"`+API 키일 때만 자동 실행되며, 그 외에는 `alignSuggestedTrackKey`로 `AI 가사 보정 가능`만 안내합니다. API 키가 없으면 외부 전송이 일어나지 않습니다.
- 자동 분석 모드(`autoAnalyzeMode`)는 `off`(수동) / `analyze`(자동 생성: 공식·입력 가사 우선 싱크 맞추기, 없으면 AI 전사) / `align`(자동 생성 + AI 가사 보정, API 키 필요)입니다.
- 소스 탐색은 Main의 `src/main/services/lyrics-sources.js`와 `src/main/ipc/transcription-ipc.js`가 담당하며, Renderer의 분석 모드 계획은 `LyricsJobManager.resolveSyncPlan`이 계산합니다.

## 4. 저장 데이터 (`AppData\Roaming\auto-lyrics-player`)
| 항목 | 위치·형식 | 비고 |
| :--- | :--- | :--- |
| 가사 캐시 | `lyrics-cache/<cacheKey>.json` (`cache-manager.js`) | `syncOffset`, 출처 메타데이터, 평문 가사, `syncReviewed`, 줄별 `syncResolved` 필드 포함. 읽기 시 구버전 필드를 기본값으로 보정 |
| 앨범 아트·메타데이터 캐시 | `album-art-cache/`, `metadata-cache/` (`media-helper.js`) | `cacheKey` 경로 검증 적용, 추출 실패 결과는 캐시하지 않음 |
| 설정 | `settings.json` (`settings-manager.js`) | 기본 키 예: `theme`(`lyra`/`emerald`), `sttEngine`, `model`, `whisperDevice`, `vocalIsolation`, `geminiApiKey`, `geminiModel`, `autoAnalyzeMode`, `lrclibPreLookup`, `shortcuts`(재생 9종 + 가사 편집 전용 `WASD+QER` 7종, 기본값 깊은 병합 · 내부 물리 키 `e.code` 저장, UI 표시만 `formatShortcutLabel` 변환), 플로팅 스타일 |
| 플로팅 창 위치 | `floating-bounds.json` | |
| 모델·CUDA 팩·보컬 모델 | 하위 디렉터리 (`*-manager.js`) | 다운로드는 `download-helper.js` 공용(HTTPS 강제 · CUDA 팩 `SHA256SUMS.txt` 검증) |
| Renderer `localStorage` | `playlist`, `playlist_index`, `player_volume` | Base64 `albumArt` 등 대용량/임시 필드는 저장에서 제외 |

- 키 삭제·이름 변경은 금지, 추가 시 기본값 폴백을 제공합니다(`AGENTS.md` 2-1).
- `geminiApiKey`는 설정에 저장되는 민감 값이므로 로그·오류 메시지에 노출하지 않습니다.

## 5. 빌드·패키징
- 런타임·빌드 기준: Node.js `>= 22.12.0` (`electron` 45 / `@google/genai` 3).
- `npm run build` = `scripts/setup-binaries.js`(Python → PyInstaller `--onefile`, `--collect-all onnxruntime` 포함 → `bin/win32/transcribe.exe` 등) + `electron-builder --win`.
- 산출물(`dist/`, `bin/`, `out/`, `benchmark/`)은 `.gitignore` 대상입니다.
- CI: `.github/workflows/pr-check.yml`(PR 검증), `release.yml`(머지 시 빌드·태그·릴리즈 및 `SHA256SUMS.txt` 자동 첨부).
</Content>
