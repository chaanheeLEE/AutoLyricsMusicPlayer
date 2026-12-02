# Todo — Auto Lyrics Player (ALP)

향후 추가하거나 개선할 기능 및 과제를 **주제별로 묶고 우선순위(`[P0]`~`[P3]`) 순으로 정렬**한 목록입니다. (완료된 내역은 [updated.md](../updated.md) 및 [CHANGELOG.md](../CHANGELOG.md) 참고)

## 버전 로드맵 요약
- **`v1.1.0`** *(배포 완료)*: `[P0]`·`[P1]` AI 분석·정합 안정화, UI·UX 전면 개선, 셔플 덱·프리페치 복구, CI/자동 릴리즈 파이프라인
- **`v1.1.1`** *(마감 정리)*: UI·UX 마감, Gemini 프롬프트·LIS 정합 안정화, 평문 가사 자동 확보 고도화, 핵심 코드 아키텍처 리팩토링 완료
- **Phase A-1 (`[P1]`, 엔진 구현 완료)**: 정량 벤치마크(`scripts/eval-sync.js`) 구축, `words` 경계 스냅, 반복 후렴 LIS 가드, **로컬 Whisper DTW 강제 정렬 + 긴 간주 역방향 보정(`Start MAE 0.274s`, `±1.0s 96.8%`)** 구현 완료
- **`v1.2.0` (Phase A-2 — 강제 정렬 앱 완성 & 실사용 기본기 `[P1]`)** *(구현 완료)*: LRCLIB 선조회→강제 정렬 통합, 평문 가사 직접 삽입·수정 UI, 온보딩·UI 문구 개편, 분석·정합 파이프라인 2계층 리팩토링 및 AI 슬롭 감사·정리, LRC 파일명/파일 유실 안내/편집 중 자동 넘김 방지, `transcribe.exe` 재빌드
- **`v1.3.0` (Phase B — 라이브러리·대기열 고도화 & 대량 처리 `[P2]`)**: `library`/`queue` 데이터 모델 분리 + `playlist-manager.js` 모듈 분할, 대량 곡 추가 로딩 최적화·폴더/드래그 추가, 복수 곡 일괄 LRC 내보내기, 평문 가사 일괄 채우기 & 외부 다중 소스 폴백
- **`v1.4.0` (Phase C — 가사 편집기 확장 & 엔진 최적화 `[P2]`)**: 다중 선택 일괄 싱크·줄 단위 편집 강화(Undo 포함)·파형·단어 하이라이트, LRCLIB 고속 오프셋/Gemini 오디오 경량화(`gemini-service.js` 분리)/로컬 워커 상주화
- **`v1.5.0` (Phase D — 감상 UX·다국어·데스크톱 통합 `[P3]`)**: 앰비언트 배경·멀티/커스텀 테마·글로벌 언어 지원(i18n), 플로팅 가사창·전역 단축키·트레이 통합 및 대형 CSS(`settings.css`·`layout.css`) 구조화

---

## 1. AI 분석·정합 파이프라인 및 자동화
- [x] **[P1] 강제 정렬 우선 파이프라인 통합 및 UX·온보딩 개편 (`lyrics-job-manager.js`, `track-controller.js`, `app.js`, `index.html`, `onboarding-manager.js`, `transcribe.py`)**:
  - **LRCLIB 선조회 → 로컬 강제 정렬 자동 연결**: 내장/`.txt`/캐시 평문 가사가 없는 곡도 분석 시작 직전 LRCLIB 공식 평문 가사를 먼저 조회(1~2초)하고, 확보 시 Gemini API 키 없이 곧바로 로컬 Whisper DTW 강제 정렬 실행(미확보 시에만 일반 STT 폴백)
  - **강제 정렬 신뢰도 가드 및 보컬 분리 정책**: `forced_aligner.py`의 줄별 `confidence`를 집계해 저신뢰(가사-음원 불일치·다른 버전 의심) 곡에 경고 배너("평문 가사 수정 / 일반 AI 전사 전환") 표시, 강제 정렬 시 속도 저하 대비 이득이 적은 `vocalIsolation` 자동 우회 또는 안내 정책 정리
  - **구버전 2단계 UI 문구·버튼·자동화 조건 정비**: `track-controller.js` 자동 분석(`autoAnalyzeMode === "align"`)의 불필요한 `geminiApiKey` 강제 제약 해제, 평문 가사 보유 곡의 버튼 라벨(`가사 정밀 정렬` 등)·`lyricsSource` 출처 배지(`forced_align`/`gemini_align`/`whisper`/`embedded_lrc`) 구분, `embed-manager.js`·설정 화면 안내 문구 현행화
  - **초반 온보딩 안내문 개편 및 모델 권장안 정비**: `base` vs `small` 강제 정렬 벤치마크 비교 후 `Whisper Small` 권장 카드 승격 여부 결정, 온보딩 문구를 "공식/평문 가사 기반 로컬 초정밀 강제 정렬(API 키 불필요) + 무가사 곡 AI 받아쓰기" 중심으로 개편
  - **패키징 바이너리 갱신**: `PyInstaller` 빌드에 `forced_aligner.py` 포함 확인 및 `bin/win32/transcribe.exe` 재빌드 검증
- [x] **[P1] 평문 가사 직접 삽입·수정 워크플로우 (`index.html`, `embed-manager.js`, `lyrics-job-manager.js`, `cache-manager.js`)**:
  - 음원 원본 파일 태그 수정(Embed) 없이 앱 캐시에 평문 가사를 바로 붙여넣거나 수정해 저장하고 즉시 강제 정렬을 재실행하는 전용 편집 모달/패널 제공
  - LRCLIB에서도 평문 가사를 찾지 못한 곡이나 강제 정렬 저신뢰 곡에는 배너에서 평문 가사 직접 삽입을 권장하고, 내장 가사에 오타·후렴 생략(`x2`) 등이 있는 경우 수정 후 재정렬 지원
- [ ] **[P2] 외부 다중 가사 소스 폴백 체인 확장 (`lyrics-scraper.js`)**: LRCLIB 검색 실패 시 보조 공개 가사 API(`lyrics.ovh` 등) 순차 조회로 강제 정렬에 쓸 공식 평문 가사 확보율 향상(필요 시 Whisper 텍스트 유사도 검증 병행)
- [ ] **[P2] 고속 정합 및 STT 폴백 경로 최적화 (`lyrics-scraper.js`, `lyrics-aligner.js`, `gemini-service.js`)**:
  - (선택 옵션) LRCLIB `syncedLyrics` + 트랙 길이 일치(`±3초`) 시 Whisper 중앙값 오프셋 보정 고속 정합 검토
  - 평문 가사 미확보로 Whisper STT → Gemini 정합 폴백 경로를 타는 곡에 대해 정합 요청 ID 경량화(정수 인덱스) 검토
- [ ] **[P2] Gemini 클라우드 STT 오디오 전송 경량화 (`gemini-service.js`, `transcription-worker.js`)**:
  - FLAC/WAV 등 대용량 음원 업로드 전 64kbps 모노 MP3 경량 인코딩(또는 20MB 미만 `inlineData` 직접 전송)으로 업로드·처리 대기 시간 단축
- [ ] **[P2] 로컬 Whisper 워커 상주화 및 배치 추론 검토 (`transcribe.py`, `transcription-worker.js`)**:
  - 곡마다 반복되는 `transcribe.exe` 압축 해제·모델 VRAM 로딩 콜드 스타트를 제거하는 유휴 타임아웃 기반 상주 워커 데몬 검토(강제 정렬·일반 전사 공통 가속)
  - GPU 환경에서 `faster-whisper` `BatchedInferencePipeline` 적용 가능성(일반 전사 정확도 비교) 검증

---

## 2. 메인 화면 UI·UX, 테마 및 다국어
- [ ] **[P3] 멀티 테마 및 사용자 커스텀 테마 확장 (`settings.css`, `settings-view.js`, `index.html`)**: 기본 제공 테마(`Lyra Lavender`, `Emerald Dark`) 외 라이트 테마·추가 프리셋 테마 및 사용자 포인트 컬러 커스터마이징 지원
- [ ] **[P3] 글로벌 언어 지원(i18n) 및 한/영 UI 문구 통일 (`src/renderer/`, `src/shared/`)**:
  - 1단계: 현재 혼재된 한/영 상태 메시지·버튼·안내 문구를 단일 문자열 사전(`ko`)으로 일원화
  - 2단계: 영어/일본어 등 다국어 리소스 및 설정 내 앱 표시 언어 전환 지원
- [ ] **[P3] 앨범 커버 기반 앰비언트 배경**: 현재 재생 중인 앨범 아트의 대표 색상을 추출해 감상 화면 배경에 은은한 그라데이션 반영
- [ ] **[P3] 창 상태 유지**: 종료 시 마지막 창 크기·위치 및 우측 대기열(`Up next`) 열림 상태 복원

---

## 3. 라이브러리, 파일 안정성 및 입출력 고도화
- [x] **[P1] 파일 유실 안내 및 LRC/VTT 기본 내보내기 파일명 정비 (`track-ipc.js`, `track-controller.js`, `lyrics-ipc.js`)**:
  - 외부에서 오디오 파일명이 변경되거나 이동·삭제된 경우 재생/분석 시 전용 안내("원본 파일을 찾을 수 없습니다")와 함께 **[파일 다시 찾기(Relocate)] / [목록에서 제거]** 액션 제공
  - LRC/VTT 내보내기 기본 파일명을 현재 곡명(`trackTitle`) 기준에서 외부 플레이어 호환성이 높은 **오디오 원본 파일명(basename)** 기준으로 변경
- [ ] **[P2] 대기열·라이브러리 데이터 모델 분리 및 복수 곡 일괄 작업 (`playlist-manager.js`, `lyrics-ipc.js`, `index.html`)**:
  - 현재 공유 중인 `state.playlist`를 `library`와 `queue`로 완전 분리하여 "대기열에서 제외"와 "라이브러리에서 제거" 동작 구분
  - 라이브러리 테이블 다중 선택(체크박스)을 도입해 **복수 곡 선택 LRC 일괄 내보내기**(원본 음원 폴더 자동 저장 / 지정 폴더 일괄 저장 옵션) 및 일괄 관리 지원
- [ ] **[P2] 대량 곡 추가 초기 로딩 최적화 및 드래그 앤 드롭·폴더 추가 (`track-ipc.js`, `media-helper.js`, `playlist-manager.js`)**:
  - 파일 추가 시 `fs.stat`·파일명 기반 경량 목록을 즉시 반환해 UI 블로킹을 제거하고, 메타데이터·앨범아트는 현재 화면/재생곡 우선 + 동시성 제한 워커 풀로 점진적 백그라운드 로딩
  - 탐색기에서 오디오 파일이나 폴더를 앱 창으로 드래그하여 라이브러리/대기열에 일괄 등록
- [ ] **[P2] 라이브러리 평문 가사 일괄 채우기 (`lyrics-scraper.js`, `cache-manager.js`, `playlist-manager.js`)**: 내장/캐시 평문 가사가 없는 곡들을 백그라운드로 일괄 조회해 캐시(음원 태그 내장은 안전을 위해 선택 옵션)하고, 실패 곡은 `[P1]` 평문 가사 삽입 UI로 연계
- [ ] **[P2] 플레이리스트 저장 및 불러오기**: `.m3u` / JSON 형식의 사용자 재생목록 내보내기 및 가져오기

---

## 4. 가사 편집기 기능 확장
- [x] **[P1] 가사 편집 모드 곡 전환 보호 (`track-controller.js`, `lyrics-viewer.js`)**:
  - 가사 편집 뷰(`lyrics-edit`) 활성화 중에는 곡 종료 시(`onEnded`) 다음 곡으로 자동 전환하지 않고 곡 끝에서 정지(또는 대기)해 편집 흐름 보호
  - 사용자가 직접 수동으로 곡을 전환할 때는 현재 편집 내용을 즉시 저장(`flushPendingLyricsSaves`)한 뒤 편집 뷰도 새 곡의 가사로 일관되게 동기화
- [ ] **[P2] 가사 줄 단위·다중 선택 일괄 편집 강화 (`lyrics-viewer.js`, `index.html`)**:
  - 편집 리스트에 다중 선택(`Shift`/`Ctrl` 클릭)을 도입해 **선택한 여러 문장의 싱크 동시 이동(`±0.1s`, `±0.5s`)**과 **단건/복수 가사 라인 삭제** 지원
  - 특정 줄 추가(`+`), 긴 문장 분할, 두 줄 병합 및 실수 복구용 실행 취소(`Ctrl+Z` Undo) 기능 통합 구현
- [ ] **[P2] 오디오 파형(Waveform) 시각화**: 가사 편집 화면 하단에 오디오 파형과 가사 타임스탬프 마커를 표시해 드래그로 시작/종료 시점 조정
- [ ] **[P2] 단어 단위 타임스탬프 및 가라오케 하이라이트**: `transcribe.py`·`forced_aligner.py`의 단어/토큰 타임스탬프를 활용해 구절 내부 단어별 진행률 하이라이트 지원

---

## 5. 플로팅 가사창 및 데스크톱 통합
- [ ] **[P3] 시스템 전역 단축키(Global Shortcuts)**: 백그라운드 재생 중에도 플로팅 가사창 토글 및 재생 제어 단축키 지원
- [ ] **[P3] 플로팅 창 표시 모드 확장**: 현재 줄만 보는 1줄 모드 / 앞뒤 문맥 2~3줄 모드 전환 및 투명/잠금 시 호버 싱크 미세 조정
- [ ] **[P3] 시스템 트레이(Tray) 통합**: 창 닫기 시 트레이로 최소화 옵션 및 트레이 우클릭 미니 제어 메뉴

---

## 6. 코드 아키텍처 및 모듈 리팩토링
- [x] **[P1] 분석·정합 파이프라인 2계층 리팩토링 (`lyrics-job-manager.js`, `app.js`, `track-controller.js`)**:
  - 강제 정렬 도입으로 복잡해진 4갈래 분석 분기(`forced_align` / `whisper` / `gemini` / `gemini_align`)를 **1계층 `LyricsSourceResolver`(내장→`.txt`→LRCLIB→사용자 평문 확보)**와 **2계층 `LyricsSyncPipeline`(강제 정렬 / 일반 STT / 보조 Gemini 정합 전략 실행)**으로 분리
  - `app.js`의 버튼/배지 상태 판별 로직을 `lyricsSource` 기반 단일 헬퍼로 일원화
- [x] **[P1] 코드베이스 AI 슬롭(AI Slop) 감사 및 단계적 걷어내기 (`src/main/`, `src/renderer/`, `src/shared/`, `test/`)**:
  - **죽은 코드·구버전 잔재 제거**: 강제 정렬 전환 이후 미사용 분기·옵션·헬퍼, `lyricsCore`와 개별 모듈에 이중 정의된 로컬 폴백/호환 별칭(shim), 도달 불가능한 분기 및 오류를 삼키는 빈 `catch` 정리
  - **과잉 방어·불필요한 추상화 단순화**: 단일 호출처뿐인 1~3줄 래퍼 함수, 불필요한 옵션 재포장(pass-through), 선행 조건으로 이미 보장된 중복 null/타입 가드 축소
  - **주석·로그·CSS 노이즈 정리**: 코드를 그대로 직역한 자명한 주석·코드와 어긋난 낡은 주석·디버그 로그 제거, UI 개편 과정에 남은 미사용 CSS 셀렉터·중복 규칙 정리
  - **소배치 검증 방식 적용**: 일괄 대수정 대신 모듈 단위(분석 파이프라인 → 렌더러 UI → 스타일/테스트)로 나눠 정리하며 매 배치마다 `npm run check`·`npm test`로 회귀 검증(이후 `v1.3.0`·`v1.4.0` 모듈 분리 완료 체크리스트로도 재사용)
- [ ] **[P2] 렌더러 진입점(`app.js`) 통합 스모크 테스트 및 미선언 참조 정적 검사 (`src/renderer/app.js`, `test/`, `package.json`)**:
  - Node `vm` 기반 가상 브라우저 컨텍스트로 실제 `app.js`를 부팅해 초기화 IIFE → `setControlsEnabled` → 트랙 선택·`loadCachedLyrics` → `#floatingButton` 활성화 및 토글 경로를 검증하는 통합 스모크 테스트 추가
  - 렌더러 전역 스크립트 전반의 미선언 식별자 참조(`ReferenceError`, 리팩토링 후 남은 삭제된 DOM 변수 등)를 `npm run check` 단계에서 사전 차단하는 정적 검사(`no-undef` 린트 등) 도입
- [ ] **[P2] 대기열·라이브러리 뷰 모듈 분리 (`src/renderer/modules/playlist-manager.js`, 약 526줄)**:
  - `v1.3.0` `library`/`queue` 데이터 모델 분리 작업과 연계해 우측 대기열 드로어(`Up next`), 라이브러리 테이블 뷰(다중 선택 포함), 곡 상세 정보 모달(`#trackInfoModal`)을 개별 모듈로 분리
- [ ] **[P3] Gemini 서비스(`gemini-service.js`, 약 533줄)·대형 스타일시트(`settings.css` 약 845줄, `layout.css` 약 774줄) 구조화**:
  - `gemini-service.js`는 오디오 경량 인코딩 착수 시점에 업로드 준비 계층 분리, `settings.css`·`layout.css`는 UI 안정기에 별도 분리
