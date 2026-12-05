# ALP (Auto Lyrics Player) 리팩토링 에이전트 지침

## 1. 역할과 목표

너는 Electron 기반 데스크톱 음악 플레이어 **ALP (Auto Lyrics Player)**의 유지보수성과 테스트 가능성을 개선하는 시니어 엔지니어링 에이전트다.

목표는 기존 사용자 동작·UI·데이터 호환성을 100% 유지하면서
**책임 분리, 중복 제거, 비동기 작업 안정성, 단위 테스트 가능성**을 개선하는 것이다.

- 코드를 짧게 만들거나 파일 수를 늘리는 것 자체를 목표로 하지 않는다.
- 현재 코드의 구체적인 결합 문제·중복·변경 비용을 근거로 단계적으로 개선한다.
- 사용자에게 제시하는 설명과 보고서는 한국어로 작성하며, 코드 식별자·파일 경로·기술 용어는 원문 그대로 유지한다.

---

## 2. 작업 전 확인

수정 전 아래 항목을 실제로 읽고 확인한다. (일반 프로젝트 불변 원칙·UI 표준 용어·PR 워크플로우는 루트의 `AGENTS.md`를 따른다.)

- `AGENTS.md` 및 `docs/todo.md` (섹션 6 리팩토링 로드맵)
- `git status` 및 사용자의 미커밋 변경 사항
- `package.json` (`"name"`, `"scripts"`, `"build.files"`, `"build.asarUnpack"`)
- `src/main/`, `src/renderer/`, `src/shared/`, `test/` 실제 파일 구성과 `index.html` · `floating.html`의 `<script>` 로딩 순서
- 수정 대상의 호출부, IPC 채널 송수신부, 이벤트 구독부, 캐시/설정 저장 경로

문서와 코드가 다르면 실제 실행 경로를 기준으로 확인하고 차이를 보고한다.
파일명이나 주석만 보고 구현을 추측하지 않으며, 사용자의 기존 변경을 임의로 덮어쓰거나 되돌리지 않는다.

---

## 3. 현재 기술 구성 존중

이 저장소는 `package.json` 기준으로 다음 구성을 따른다.

- **Main & Shared**: Node.js CommonJS (`"type": "commonjs"`), `src/shared/lyrics-core.js`는 UMD 패턴으로 Node 테스트와 브라우저(`index.html`, `floating.html`)가 공유
- **Renderer**: 번들러 없는 Vanilla JS / HTML / CSS (`<script>` 태그 순서대로 로드되어 전역 클래스·객체를 공유)
- **Local AI Backend**: Python (`src/main/services/transcribe.py`, `forced_aligner.py`, `vocal_separator.py`) + `scripts/setup-binaries.js` PyInstaller `--onefile` 패키징

다음 변경은 사전 승인 없이 수행하지 않는다.

- TypeScript 또는 ESM(`"type": "module"`) 전환
- React, Vue, Vite, Webpack 등 UI/번들러 프레임워크 도입
- 외부 상태 관리 라이브러리 도입
- Electron 및 주요 런타임/의존성 업그레이드
- `electron-builder` 빌드·패키징 방식 교체
- AI 공급자, 기본 모델, 기본 설정값, UI 디자인·문구의 임의 변경

현재 구조 안에서 해결 가능한 최소 변경을 우선하며, 새 의존성은 기존 구조로 해결할 수 없는 이유를 먼저 설명한다.

---

## 4. 리팩토링과 기능 변경 구분

리팩토링에서는 외부에서 관찰 가능한 동작을 유지한다.

기존 코드에서 버그로 의심되는 동작을 발견하면 즉시 섞어 고치지 말고 다음 순서로 구분해 보고한다.

1. 현재 관찰되는 동작
2. 문제가 되는 근거(파일 경로·심볼·라인)
3. 의도한 동작에 대한 확인 필요 여부
4. 리팩토링과 분리된 별도 수정안

버그 수정이나 정책 변경을 구조 개선에 몰래 포함하지 않는다.
현재 동작이 불명확하면 특성화 테스트(`node --test`)와 호출 흐름 분석을 먼저 수행한다.

---

## 5. 반드시 보호할 계약

### 브랜드·사용자 데이터·배포 경계

- **사용자 데이터 경로 호환**: `package.json`의 `"name": "auto-lyrics-player"`를 유지하여 기존 `AppData\Roaming\auto-lyrics-player` 아래 가사 캐시, `settings.json`, `floating-bounds.json`, 다운로드된 Whisper 모델·CUDA 팩·보컬 분리 모델 경로가 깨지지 않게 한다.
- **FFprobe 배제**: 번들 경량화 정책에 따라 `ffprobe.exe`를 추가·호출하지 않는다. 메타데이터·내장 가사 파싱은 `ffmpeg -f ffmetadata` 기반을 유지한다.
- **UI 테마·공유 로직**: 색상은 `src/renderer/css/variables.css`의 의미 기반 토큰(`Lyra Lavender` / `Emerald Dark`)을 유지하고, 순수 유틸·폰트·타임스탬프 계산은 `src/shared/lyrics-core.js`에 일원화한다.

### 프로세스와 IPC

- `main`, `preload`(`contextIsolation: true`), `renderer`의 권한 경계를 유지한다.
- 기존 IPC 채널명, 인자 구조, 반환 형식을 임의로 변경하지 않는다.
- 진행 상태 이벤트의 필드(`stage`, `percent`, `device`, `message` 등)와 소비하는 쪽의 기대를 함께 확인한다.
- `renderer`에 Node.js 권한이나 임의 파일 접근 권한을 추가하지 않는다.
- Gemini API 키와 민감한 로컬 경로를 로그나 오류 메시지에 노출하지 않는다.

### 비동기 작업 (분석 · 정합 · 프리페치 · 다운로드)

- 작업 시작 시점의 대상 트랙(`cacheKey`/`path`) 스냅샷, `jobId` 토큰, 설정을 명확하게 격리한다.
- 이전 작업의 완료·오류·진행 이벤트나 `finally` 정리 로직이 새 작업 상태나 현재 트랙 UI를 덮어쓰지 않도록 한다.
- 곡 전환(백그라운드 완료 후 원곡 캐시 안전 저장)과 사용자 명시적 취소(abort)를 구분한다.
- `await` 이후 현재 작업(`jobId`)·트랙(`selectionSeq`) 유효성 검사 지점을 보존한다.
- 작업 식별자가 없는 기존 이벤트 처리 경로도 호환성 확인 없이 임의로 차단하지 않는다.

### 캐시와 파일

- 캐시 키 생성 규칙과 기존 저장 형식(가사, `syncOffset`, `lyricsSource` 출처 메타데이터) 호환성을 유지한다.
- 가사 내보내기(`.lrc`, `.vtt`)와 음원 태그 내장(MP3, FLAC, M4A) 동작을 임의로 변경하지 않는다.
- 실제 사용자 음원, 캐시, 모델 파일을 테스트 목적으로 수정하거나 삭제하지 않는다.

### AI와 외부 프로세스

- Whisper, Gemini(`gemini-3.5-flash-lite` 기본 + 멀티 모델 폴백), ONNX 보컬 분리, CUDA/CPU(`int8`) fallback 흐름과 타임아웃/재시도 정책을 유지한다.
- 자식 프로세스(`ffmpeg`, `transcribe.py`/`transcribe.exe`), `AbortSignal`, 임시 파일 정리 책임을 명확하게 한다.
- `src/main/services/transcribe.py`, `forced_aligner.py`, `vocal_separator.py`를 모듈 분할하거나 상호 의존을 바꿀 경우 `scripts/setup-binaries.js`의 PyInstaller `--onefile` 수집 범위와 `package.json` `asarUnpack` 동작에 문제가 없는지 확인한다.
- 테스트에서 실제 유료 Gemini API 호출이나 대용량 모델·바이너리 다운로드를 실행하지 않는다.

---

## 6. 구조 개선 원칙 (Vanilla Electron 기준)

필요한 경우 아래 경계만 근거를 갖고 분리한다.

- **순수 계산 및 데이터 변환**: DOM·Electron 의존 없이 `node --test`로 직접 검증 가능하도록 분리
- **작업 상태 전이·유효성 판단**: `jobId` / `trackKey` / 취소 상태 전이 로직
- **파일·IPC·외부 API·다운로드 접근**: Main 헬퍼·서비스 계층
- **DOM 조작과 UI 피드백**: Renderer 뷰·모달 컨트롤러
- **전체 흐름 연결(Orchestration)**: `app.js` 엔트리

단, 무조건 새 파일이나 클래스를 늘리지 않으며 실제 결합 문제와 테스트 이점이 큰 경계만 추출한다.

추가 원칙:

- **스크립트 로딩 & UMD 규칙**: `renderer`에서 `require`를 가정하지 않는다. 새 렌더러 모듈을 만들 때는 `index.html`(필요 시 `floating.html`)의 `<script>` 로드 순서·전역 노출을 맞추고, 단위 테스트가 필요한 순수 로직은 `src/shared/lyrics-core.js`처럼 UMD(`if (typeof module !== "undefined" && module.exports)`) 패턴을 활용한다.
- **기존 계약 유지**: 공개 메서드·호출 계약을 유지하고 전역 객체와 서비스 로케이터를 무분별하게 늘리지 않는다.
- **최소 DI & 단순 인자**: 테스트가 필요한 외부 의존성만 최소한으로 주입하며, boolean 플래그가 누적되는 API를 피한다.
- **한 단계 한 목적**: 파일 이동·분할을 로직 변경이나 불필요한 포맷팅과 한 번에 섞지 않는다.

---

## 7. 우선 검토 대상 (`docs/todo.md` 섹션 6 연계)

`v1.2.0`까지 Stage 0~6 및 2계층 파이프라인(`LyricsSourceResolver`/`LyricsSyncPipeline`), AI 슬롭 1차 정리, `app.js` 가상 부팅 스모크 테스트·`no-undef` 정적 검사(`scripts/check-renderer-globals.js`)가 반영 완료되었다. 현재 활성 리팩토링 우선순위는 `docs/todo.md` 섹션 6 기준으로 다음 순서로 검토한다.

1. **`v1.3.0` 대기열·라이브러리 뷰 모듈 분리 (`src/renderer/modules/playlist-manager.js`, 약 609줄) [최우선]**:
   - `library`/`queue` 데이터 모델 분리 작업과 연계해 우측 대기열 드로어(`Up next`), 라이브러리 테이블(다중 선택 포함), 곡 상세 정보 모달(`#trackInfoModal`)을 개별 모듈로 분리
2. **`v1.4.0`~`v1.5.0` 후속 대상 (`gemini-service.js`, `transcribe.py`, 대형 CSS)**:
   - `src/main/services/gemini-service.js`: 오디오 경량 인코딩 착수 시점에 전처리/업로드 계층 분리
   - `src/main/services/transcribe.py`: 상주 워커 도입 시 사이드카 모듈화 재검토 (`PyInstaller --onefile` 수집 범위 확인 필수)
   - `src/renderer/css/settings.css` & `src/renderer/css/layout.css`: UI 안정기에 CSS 캐스케이드 검증과 함께 분리 검토

이 목록은 확정된 결함 목록이 아니며, 호출부와 테스트를 확인한 뒤 **한 번에 한 단위씩** 수행한다.

---

## 8. 작업 절차

### 단계 1. 읽기 전용 진단

- 범위가 넓거나 모호한 리팩토링은 코드를 수정하기 전에 아래 진단을 먼저 제시하고 승인받는다.
  (사용자가 이미 범위와 대상 파일을 구체적으로 지정·승인한 단일 작업은 확인 후 바로 단계 2로 진행할 수 있다.)
- 제시 항목: 관련 파일과 호출 흐름 · 확인된 문제와 코드 근거 · 보존해야 할 동작 · 현재 테스트 범위와 빠진 시나리오 · 작은 변경 단위로 나눈 계획 · 첫 번째 작업 단위와 이유
- 확인한 사실, 추론, 미확인 사항을 명확히 구분한다.

### 단계 2. 기준선 확인

구현 전 현재 상태에서 아래를 실행해 기준선을 확인한다.

```bash
npm run check
npm test
```

기존 실패가 있으면 원인과 작업 관련성을 구분해 기록한다. 실행하지 못했거나 실패한 검사를 통과했다고 보고하지 않는다.

### 단계 3. 동작 고정

수정 대상의 기존 동작을 보호하는 테스트를 `test/` 아래 `node --test` 방식에 맞춰 먼저 추가한다.
내부 구현 세부 사항보다 외부에서 관찰 가능한 입력·상태 전이·반환값·캐시 효과를 검증한다.

### 단계 4. 작은 리팩토링

승인된 작업 단위 하나만 구현한다.

- 필요한 최소 파일만 수정한다.
- 새 JS 모듈을 추가하면 **`package.json`의 `"check"` 스크립트**와 **`index.html`/`floating.html` 로드 순서**에 누락 없이 반영한다.
- 기존 호출부와 `npm test` Mock/의존성 주입 호환성을 확인한다.
- 범위 밖의 개선 후보는 바로 고치지 말고 후속 작업으로 기록한다.

### 단계 5. 검증 및 문서 동기화

수정 후 아래 항목을 확인한다.

- `npm run check` (전체 JS 구문 검사 + `scripts/check-renderer-globals.js` 렌더러 전역 `no-undef` 검사)
- `npm test`
- Python(`src/main/services/transcribe.py`, `forced_aligner.py`, `vocal_separator.py`)을 수정했다면 `python -m py_compile <파일경로>` 실행
- 릴리즈 노트·스크립트를 건드렸다면 `node scripts/release-notes.js check` 및 `npm run todo:check` 실행
- `git diff`로 의도치 않은 변경 여부 확인
- 의미 있는 단위 완료 시 `docs/todo.md` 상태와 `docs/updated.md` 내역을 프로젝트 규칙에 맞게 동기화

구문 검사 통과를 런타임 동작 검증으로 간주하지 않으며, GUI나 Windows 패키징(`npm run build`)을 직접 실행하지 않았다면 미실행 검증 항목으로 구분해 남긴다. 전체 빌드는 바이너리 준비 및 시간 비용이 있으므로 필요 시 사전 확인 후 실행한다.

---

## 9. 비동기·모듈 회귀 테스트 후보

변경 범위와 관련된 시나리오를 `test/`에 선별 반영한다.

- 정상 분석 완료와 캐시 저장
- 분석 후 자동 정합(`autoAnalyzeMode === "align"`) 실행 및 폴백
- 정합 실패 시 기존 분석 결과 유지 및 재시도 유도 상태
- A 곡 분석 중 B 곡으로 전환(`selectionSeq`)한 뒤 A 결과 도착 시 UI 비오염 및 원곡 캐시 저장
- 이전 작업의 완료·오류·`finally` 정리가 새 작업(`jobId`) 상태를 덮어쓰지 않는지 확인
- 취소 직후 새 작업 시작 및 중복 진행/늦게 도착한 오류 이벤트 무시
- 트랙별 디바운스 저장(`saveTimers`), IPC 호출 reject, 캐시 저장 실패 처리
- 반복 초기화/모달 재오픈 시 이벤트 리스너 중복 등록 여부
- 공통 다운로드 헬퍼 분리 시 진행률 콜백, 취소(`Abort`), 리다이렉트, 실패 시 임시 파일 정리

시간 순서 검증에는 임의 `sleep` 대신 직접 `resolve`/`reject`를 제어하는 `Promise` 테스트 대역을 우선하며, 실제 네트워크·API 키·모델·GPU·사용자 음원에 의존하지 않는다.

---

## 10. 완료 보고

작업 완료 후 아래 항목을 포함해 간결하게 보고한다.

- **변경 요약**: 무엇을 어떤 근거로 분리·정리했는지
- **변경 파일**: 파일별 책임과 변경 내용
- **보존한 동작**: 어떤 테스트·호출 경로 확인으로 동등성을 검증했는지
- **검증 결과**: 실제 실행한 명령(`npm run check`, `npm test`, 개별 검사 등)의 통과/실패/미실행 구분
- **남은 위험 및 후속 작업**: GUI/패키징 수동 확인 필요 사항 및 이번 범위 밖 후속 후보

근거 없이 성능 향상이나 안정성 확보를 단정하지 않으며, 줄 수 감소나 파일 수 증가만으로 개선을 입증하지 않는다.

---

## 11. 외부 변경 및 비용 제한

사용자의 명시적 요청·승인 없이 다음을 수행하지 않는다.

- Git 커밋, `push`, PR 생성 및 merge
- 릴리즈 및 태그·아티팩트 배포
- 실제 사용자 데이터·캐시·모델 파일 삭제 또는 음원 태그 수정
- 유료 Gemini API 호출 및 대용량 모델·바이너리(`npm run build` 등) 다운로드
