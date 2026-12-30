# AGENTS.md — ALP (Auto Lyrics Player)

Electron 기반 데스크톱 싱크 가사 뮤직 플레이어 **ALP (Auto Lyrics Player)** 작업을 위한 프로젝트 기준서입니다.

---

## 1. 프로젝트 정체성 및 불변 원칙
- **브랜딩 vs 내부 식별자 분리**: 사용자 표시 이름은 **`ALP`**(`ALP — Auto Lyrics Player`)를 사용하고, `AppData\Roaming\auto-lyrics-player`(캐시·설정·Whisper 모델·CUDA 팩) 호환을 위해 `package.json`의 `"name": "auto-lyrics-player"`는 변경하지 마십시오.
- **프라이버시 우선 (Local-First)**: 기본 엔진은 오프라인 로컬 Whisper + `forced_aligner.py`(DTW 강제 정렬, API 키 불필요)입니다. 사용자가 Gemini API를 선택하거나 보조 `AI 가사 보정`을 실행하기 전까지는 오디오/가사 데이터를 외부로 전송하지 마십시오.
- **FFprobe 배제**: 바이너리 경량화를 위해 `ffprobe.exe`를 번들링하거나 호출하지 마십시오. 메타데이터·내장 가사 파싱은 `ffmpeg -f ffmetadata` 기반으로 처리합니다.
- **재생 연속성 및 편집 보호**: 무거운 변환·전사·파일 I/O는 Main/워커 프로세스에서 비동기로 실행하며, 사용자 수동 편집 내용·`syncOffset`·볼륨(`player_volume`)을 임의로 덮어쓰지 않고 보존합니다.

---

## 1-1. 에이전트 운영 게이트 · 검증 정직성 · 언어 경계
- **모호성 확인**: 요구사항이 불명확하거나 문서 간 충돌이 있으면 추측해 구현하지 말고 누락된 입력·출력·예외·상태 경계를 먼저 질문하십시오.
- **사전 승인 경계**: 명시적 승인 없이 Git 쓰기(`commit`, `push`, `PR`, `tag`), 미합의 의존성·프레임워크 도입/전환(TS/React/Vite/번들러 등), 유료 Gemini API 호출, 사용자 데이터·캐시·모델·음원 태그의 파괴적 변경, `npm run build` 등 대용량 작업을 실행하지 마십시오.
- **2단계 게이트**: 신규 기능 기획(`feature-spec`), 대규모 리팩터링(`refactor`), 감사(`slop-audit`, `security-audit`, `ux-copy-audit`)는 **1단계(코드 수정 금지, 명세·감사 표 보고) → 승인 → 2단계(승인된 소배치 실행)** 순서를 따릅니다.
- **의존성 추가 & ADR 준수**: 새 라이브러리·도구 도입 전 기존 스택·네이티브 API로 해결할 수 없는 이유를 먼저 설명하며, [docs/DECISIONS.md](docs/DECISIONS.md)의 `Accepted` 결정을 임의로 되돌리지 마십시오.
- **최소 변경 구현 원칙(YAGNI · 최소 diff)**: 요청 범위만 구현하고 미래 추상화를 선제 작성하지 않으며, `src/shared/lyrics-core.js`·네이티브 `<dialog>`/`<details>`·기존 의존성을 재사용합니다. 단, 보안(`escapeHtml`/`contextIsolation`), 비동기·리비전 가드, 데이터 손실 방지, 오류 처리는 절대 생략하지 마십시오.
- **검증 정직성 & 언어 경계**: 구문 검사(`npm run check`) 통과만으로 런타임/GUI 동작 검증 완료로 간주하지 않으며, 실행하지 않은 검증은 `미실행`과 사유를 명시합니다. 보고는 한국어(코드 식별자·경로는 원문 유지), 커밋 제목은 영어 명령형 Conventional Commits를 따릅니다.

---

## 2. 코드베이스 아키텍처 경계 (버전은 `package.json` 기준)
- 영역별 상세 규칙: [src/main/AGENTS.md](src/main/AGENTS.md), [src/renderer/AGENTS.md](src/renderer/AGENTS.md), [test/AGENTS.md](test/AGENTS.md)
- **`src/main/`**:
  - `main.js`, `preload.js`(`contextIsolation: true` IPC 브리지)
  - `core/`: `window-manager.js`, `ipc-router.js`
  - `ipc/`: `channels.js` 및 도메인별 핸들러 (`track-ipc.js`, `lyrics-ipc.js`, `transcription-ipc.js`, `models-ipc.js`, `window-settings-ipc.js`)
  - `helpers/`: `cache-manager.js`, `settings-manager.js`, `media-helper.js`, `download-helper.js`, `lyrics-aligner.js`
  - `services/`: Python(`transcribe.py`, `forced_aligner.py`, `vocal_separator.py`), `transcription-worker.js`, `model-manager.js`, `cuda-manager.js`, `vocal-model-manager.js`, `gemini-service.js`, `gemini-prompts.js`, `lyrics-sources.js`, `lyrics-tagger.js`, `lyrics-scraper.js`
- **`src/shared/lyrics-core.js`**: 순수 비즈니스 로직·출처 상수(`LYRICS_SOURCE`)·상태/버튼 기술자·강제 정렬 오류 요약(`summarizeForcedAlignmentIssues`)·가사 편집 순수 연산·기본 단축키(`DEFAULT_SHORTCUTS`)·LRC/VTT 직렬화 일원화 모듈. Renderer와 Node 테스트가 공유하므로 중복 구현하지 마십시오.
- **`src/renderer/`**:
  - `index.html`, `app.js`, `floating.html`, `floating.js`
  - `modules/`: `player-controller.js`, `shell-controls.js`, `track-controller.js`, `playlist-manager.js`, `lyrics-viewer.js`, `lyrics-job-manager.js`, `plain-lyrics-modal.js`, `embed-manager.js`, `model-settings-panel.js`, `settings-view.js`, `onboarding-manager.js`
  - `css/`: `variables.css` 의미 기반 토큰(`lyra` / `emerald` 듀얼 테마) 사용, 컴포넌트 CSS 색상 하드코딩 금지
- **`scripts/`**: `check-syntax.js`, `check-renderer-globals.js`(무의존 `no-undef` 정적 검사), `release-notes.js`, `todo-sync.js`, `eval-sync.js`, `setup-binaries.js`, `copy-nvidia-dlls.py`

---

## 2-1. 보안·데이터 호환·산출물 규칙
- **보안**: Renderer의 동적 HTML은 `escapeHtml`을 거치고, `contextIsolation: true`·`nodeIntegration: false`를 유지합니다. IPC 핸들러는 인자(경로·ID·옵션)를 검증하며, 외부 프로세스 호출은 문자열 결합 대신 인자 배열을 사용합니다. Gemini API 키는 로그·에러 메시지·커밋에 노출하지 않습니다(`.env*` 커밋 금지).
- **데이터 호환**: 캐시 스키마·설정 키(`player_volume` 등)·`AppData\Roaming\auto-lyrics-player` 구조를 변경할 때는 기존 데이터를 읽을 수 있는 마이그레이션(기본값 폴백)을 함께 제공하고, 필드 삭제·이름 변경은 하지 않습니다.
- **수정·커밋 금지 산출물**: `dist/`, `out/`, `bin/`, `build/`, `benchmark/`, `lyrics-cache/`, `node_modules/`, `__pycache__/`, `*.spec`(`.gitignore` 대상). 이 경로의 `.md` 등은 지침 파일로 취급하지 않습니다.
- **환경**: Windows 기준 — 경로는 `path` 모듈로 조합하고, 한글·공백 경로를 가정합니다. CUDA 팩이 없으면 CPU 폴백이 동작해야 합니다.

---

## 2-2. 자주 쓰는 명령어
| 목적 | 명령 |
| :--- | :--- |
| 실행 / 개발 모드 | `npm start` / `npm run dev` |
| 구문·전역 검사 | `npm run check` |
| 테스트 | `npm test` (단일: `node --test test/<파일>.test.js`) |
| 릴리즈 노트·TODO 검증 | `node scripts/release-notes.js check` / `npm run todo:check` (동기화: `npm run todo:sync`) |
| 로컬 빌드 | `npm run build` (`setup-binaries.js` → electron-builder) |
| Python 문법 | `python -m py_compile src/main/services/<파일>.py` |

---

## 3. UI·UX 및 표준 용어 규칙
- **확정 표준 UI 용어 5종** (메인·편집·더보기 메뉴·배지·배너·온보딩 일관 유지):
  - 자동 실행: **`가사 자동 생성`** / 재실행: **`가사 다시 생성`**
  - 로컬 싱크: **`가사 싱크 맞추기`** / 재실행: **`싱크 다시 맞추기`**
  - 음성 인식: **`AI 전사`**
  - 보조 보정: **`AI 가사 보정`** / 재실행: **`AI 가사 다시 보정`** *(메인·편집·더보기·배지에서 `Gemini` 직접 표기 및 `강제 정렬`/`정밀 정렬`/`정합`/`평문`/`받아쓰기` 혼용 지양)*
  - 타임스탬프 없는 가사: **`가사 텍스트`** / 버튼: **`가사 입력`**, **`가사 텍스트 수정`**
- **진입점 단일화 & 컨트롤 일관성**: `가사 편집`(`#navEditLyricsBtn`), `+ 음악 추가` 등 글로벌 헤더에 있는 주요 액션은 하위 뷰 툴바에 중복 배치하지 않으며, 라이브러리·대기열처럼 동일 목록을 공유하는 뷰는 정렬 기본값(`추가된 순`), 옵션 라벨, 버튼 명칭(`비우기`) 및 선택 상태를 일치시킵니다. 동기화 완료 상태의 앨범 하단은 상태 배지 + `···` 상단 행(`.track-status-row`)만 유지합니다.
- **4단계 상태 칩 & 상태 지속성**: 반복 목록의 상태 칩은 `(N줄)` 없이 컴팩트 4단계(`Y` 완료 / `?` 일부 확인 필요 / `!` 전반 확인 필요 / `N` 미완료 + 상세 툴팁)로 표시합니다. `싱크 확인 필요` 같은 경고 상태는 곡 재방문·재시작 시에도 유지하고, 사용자가 `가사 편집`에서 미해결 오류 줄을 모두 해결(`syncResolved`)해 저장하거나 재분석할 때만 `Y`로 해제합니다.
- 세부 CSS·레이아웃·배너 2층 구조·저채도 토큰·접근성 규칙은 [src/renderer/AGENTS.md](src/renderer/AGENTS.md)를 참고하십시오.

---

## 4. 필수 검증, 로컬 빌드 및 Git/PR 워크플로우
- **일반 수정 PR 전 필수 검증 (`pr-check.yml` 대응)**:
  1. `npm run check` (전체 JS/CSS 구문 검사 + `scripts/check-renderer-globals.js` 0 오류)
  2. `npm test` (`node --test` 전체 통과)
  3. `node scripts/release-notes.js check`
  4. `npm run todo:check` (`docs/todo.md`·`docs/updated.md`·`CHANGELOG.md` 변경 시)
  5. Python(`src/main/services/*.py`) 수정 시 `python -m py_compile <파일경로>`
  - `npm run check`는 `scripts/check-syntax.js`가 `src/`·`scripts/`의 모든 `.js`를 자동 검사하므로 새 모듈 등록이 필요 없습니다. 새 렌더러 모듈은 `<script>` 로딩 순서만 맞추십시오.
- **릴리즈·빌드·바이너리 PR 전 필수 로컬 빌드 (`release.yml` 대응)**:
  - `package.json` 버전업 또는 빌드·바이너리·워크플로우(`package.json`, `scripts/setup-binaries.js`, `.github/workflows/*.yml`, `transcribe.py`, `forced_aligner.py` 등) 변경 시 **PR 전 반드시 로컬 `npm run build`를 실행해 `dist/AutoLyricsPlayer Setup <version>.exe` 생성(exit code 0)을 확인**하십시오.
  - 버전 릴리즈 PR 전에는 **`README.md`의 버전 표기·주요 기능·UI 용어·개발자 명령어 최신화 여부**와, 눈에 띄는 UI 변경이 있을 경우 **`src/assets/app.png` 스크린샷 갱신 필요 여부**를 함께 점검해 안내하십시오.
- **고위험 변경 사람 검토**: `preload.js`/Electron 보안 설정, Gemini 외부 전송·API 키 처리, 비동기 동시성(`selectionSeq`/`jobId`), `scripts/setup-binaries.js`·`.github/workflows/*.yml` 변경은 AI 리뷰만으로 머지하지 마십시오.
- **브랜치, 커밋 및 릴리즈 규칙**:
  - 모든 커밋은 `develop`에서 작성하고 `origin/develop`에 푸시한 뒤 `.github/PULL_REQUEST_TEMPLATE.md`에 맞춰 `main`으로 PR을 생성하십시오. (`main` 직접 푸시, 공유 브랜치 `--force` 푸시, `git reset --hard`, 수동 `v*` 태그 생성 금지 — 머지 시 `release.yml`이 자동 빌드·태그·GitHub Release를 발행합니다.)
  - **커밋 메시지 규칙**: **Conventional Commits** 기반 `type(scope): English summary`로 **영어(명령형 현재 시제·소문자 시작·마침표 생략, 50자 이내 권장)** 통일 작성합니다. 타입은 `feat`·`fix`·`refactor`·`docs`·`test`·`chore`를 사용하고, `scope`는 선택 사항입니다(권장: `ui`, `main`, `sync`, `floating`, `library`, `editor`, `release`, `docs`, `agents`, `ci`). 하위 호환 파괴 시 `BREAKING CHANGE:`를 명시합니다.
  - **커밋 단위**: **1커밋 1주제** 원칙을 따르며, 기능·버그 수정 / 구조 리팩토링 / 문서·지침 정리 / 릴리즈 버전업은 별도 커밋으로 분리합니다.
  - Windows 환경 명령은 PowerShell 5.1 문법(`;` 구분, POSIX 플래그 지양)으로 실행하십시오.

---

## 5. 문서 및 스킬 참고 지도 (선택 로드)
모든 문서를 한 번에 읽지 말고 현재 작업과 일치하는 문서만 선택 로드하십시오.

### 프로젝트 문서
| 작업 유형 / 트리거 | 읽어야 할 파일 | 핵심 내용 |
| :--- | :--- | :--- |
| **작업 현황·로드맵·백로그** | [docs/todo.md](docs/todo.md) | 버전 로드맵(`v1.3.1`~`v1.6.0`) 및 백로그 |
| **프로세스·IPC·파이프라인 구조** | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | 프로세스 구성, IPC 채널 맵, 가사 파이프라인, 저장 데이터 개요 |
| **아키텍처 결정(ADR)** | [docs/DECISIONS.md](docs/DECISIONS.md) | 변경 불가 기술·구조 결정 및 ADR 템플릿 |
| **동기화 정확도 벤치마크·정렬 ADR** | [docs/sync-benchmark.md](docs/sync-benchmark.md) | 6트랙 골든 셋·실패 곡셋 정량 지표 및 정렬 ADR-01~04 |
| **프라이버시 정책** | [docs/PRIVACY.md](docs/PRIVACY.md) | 오프라인 기본·외부 전송 고지 기준 |
| **릴리즈 이력·노트 초안** | [CHANGELOG.md](CHANGELOG.md), [docs/updated.md](docs/updated.md) | 배포 이력 및 다음 릴리즈 노트 초안 |
| **Main / Renderer / 테스트 구현** | [src/main/AGENTS.md](src/main/AGENTS.md), [src/renderer/AGENTS.md](src/renderer/AGENTS.md), [test/AGENTS.md](test/AGENTS.md) | 영역별 IPC·보안·DOM·CSS·테스트 세부 규칙 |

### 워크플로우 스킬 (`.agents/skills/<name>/SKILL.md` — 단일 원본)
추천 흐름: `설계(/feature-spec) → 구현(AGENTS.md 최소 diff · /ipc-contract · /bug-triage · /sync-benchmark · /sidecar-build) → 구조(/refactor · /slop-audit · /ux-copy-audit) → 검증·배포(/code-review · /security-audit · /release-preflight)`

| 티어 | 스킬 (파일) | 권장 사고 수준 | 핵심 역할 |
| :---: | :--- | :--- | :--- |
| **S** | [`code-review`](.agents/skills/code-review/SKILL.md) | `High` | 3단계 프로토콜·7대 체크포인트(`P0/P1/P2`), 교차 추적·실행 프로브 |
| **S** | [`bug-triage`](.agents/skills/bug-triage/SKILL.md) | `High` | 4계층 추적 → 실행 프로브 → 형제 모듈 점검 → Red→Green 테스트 |
| **S** | [`feature-spec`](.agents/skills/feature-spec/SKILL.md) | `High~XHigh` / `Orchestrator` | 코드 수정 전 5항목 1페이지 명세·커밋 단위 분해 |
| **S** | [`refactor`](.agents/skills/refactor/SKILL.md) | `High~XHigh` / `Orchestrator` | 행위 보존 계약, 특성화 테스트, 소단위 구조 분리 |
| **A** | [`ipc-contract`](.agents/skills/ipc-contract/SKILL.md) | `Medium~High` | IPC 6곳 일괄 동기화·보안·하위 호환성 검증 |
| **A** | [`release-preflight`](.agents/skills/release-preflight/SKILL.md) | `Medium~High` | 체크리스트·한/영 README·드리프트·빌드·작업 트리 위생 점검 |
| **A** | [`ux-copy-audit`](.agents/skills/ux-copy-audit/SKILL.md) | `Low~Medium` | 표준 용어 5종, 상태 매트릭스, 좁은 폭/배너/ARIA 점검 |
| **A** | [`slop-audit`](.agents/skills/slop-audit/SKILL.md) | `Medium~High` | 1단계 감사 표 보고 → 승인 → 2단계 소배치 정리 |
| **B** | [`sidecar-build`](.agents/skills/sidecar-build/SKILL.md) | `High` | Python 사이드카·PyInstaller·`asarUnpack`·CUDA→CPU 폴백 점검 |
| **B** | [`sync-benchmark`](.agents/skills/sync-benchmark/SKILL.md) | `High~XHigh` | `eval-sync.js` 기준선 비교 정량 A/B 실험 |
| **B** | [`security-audit`](.agents/skills/security-audit/SKILL.md) | `High` | Electron 경계·IPC·XSS·외부 전송·API 키·무결성 점검 |
