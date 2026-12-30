# src/renderer/ 작업 지침

루트 [AGENTS.md](../../AGENTS.md)의 UI 용어·레이아웃 규칙을 전제로, Renderer 수정 시 추가로 지킬 규칙입니다.

## 1. 스크립트 로딩과 전역
- 번들러가 없으며 `index.html`/`floating.html`의 `<script>` 순서대로 전역 클래스·객체를 공유합니다. 순서는 `lyrics-core.js` → `modules/*` → `app.js`입니다.
- 새 모듈 추가 시 두 HTML(필요한 쪽)의 로딩 순서, 필요하면 `scripts/check-renderer-globals.js` 허용 전역을 함께 갱신합니다.
- 변경 후 `npm run check`로 `no-undef` 0 오류를 확인합니다.
- 순수 로직·상태 기술자는 `src/shared/lyrics-core.js`에 두고 중복 구현하지 않습니다.

## 2. 보안·DOM·접근성
- 사용자·파일 메타데이터(제목, 가사 등)를 `innerHTML`에 넣을 때는 `window.lyricsCore.escapeHtml`을 사용하고, 가능하면 `textContent`를 우선합니다.
- Main 접근은 `preload.js`가 노출한 `window.lyricsPlayer` API로만 합니다.
- **접근성(a11y) 핵심 제약**: `div`/`span`을 클릭 버튼화하지 않고(`<button>` 사용) `:focus-visible` 아웃라인을 제거하지 않습니다. 아이콘 전용 버튼은 `aria-label`을 두고, `aria-expanded` 등 ARIA 상태 속성은 JS 열기/닫기·토글 경로와 반드시 동기화하며, 모달은 `ESC`/포커스 관리를 지원하고 상태는 색상 외 텍스트·아이콘을 병기합니다.

## 3. 비동기 경합·상태 무결성
- 곡 전환·분석 작업 결과를 반영할 때 `selectionSeq`/`jobId`로 늦게 도착한 응답을 폐기하고, 동일 트랙 내 후속 편집·삭제 리비전도 보호합니다(`isEditing` 불리언 단독 의존 금지).
- 결합 상태(`lyrics`·`lyricsSource`·`lastAlignmentQuality`·`syncReviewed`·`undoStack`/스냅샷)는 원자적으로 갱신·초기화하고 실패·취소 시 일관되게 보존/롤백합니다.
- 수동 편집 내용·`syncOffset`·`player_volume`을 갱신 로직이 덮어쓰지 않게 합니다.
- 열기→무변경→저장(no-op) 및 표시 반올림(`0:12.3`)·클램프처럼 실제 전후 값이 안 바뀐 경우에 수정·삭제·`syncResolved`를 트리거하지 않으며, Enum/상태값 확장 시 허용 목록(`safeKind`) 등 모든 소비자를 동기화합니다.
- **중복 실행 방지 & 리스너·타이머 정리**: 비동기 작업 진행 중에는 `disabled` 또는 `jobId` 가드로 중복 트리거를 차단하고, 모달 재오픈 시 이벤트 리스너 중복 등록 및 `saveTimers`/`autoAnalyzeTimer` 누수를 방지합니다.

## 4. CSS
- 색상은 `css/variables.css`의 의미 토큰(`lyra`/`emerald` 듀얼 테마)만 사용하고 컴포넌트 CSS에 하드코딩하지 않습니다.
- 버튼·칩·배지는 `white-space: nowrap; flex-shrink: 0`으로 보더 형태 변형을 방지합니다. 1줄 툴바는 `flex-wrap: nowrap`과 가변 검색창(`clamp`, `min-width: 0`)으로 우측 대기열(`Up next`)이 열린 좁은 폭에서도 두 줄로 불어나지 않게 유지하며, 다열 테이블은 `table-layout: fixed`로 상태·작업 열을 고정하고 가변 텍스트 열에만 말줄임(`ellipsis`)을 적용합니다.
- **배너 2층 구조 & 단일 강조**: 문구와 버튼이 2개 이상 함께 놓이는 배너는 1층(아이콘·가로 전체 문구·우측 끝 닫기 `×`) / 2층(액션 버튼 좌측 정렬) 구조로 배치하고, 우선 액션 1개만 저채도 액센트 톤으로 강조합니다.
- **저채도 2색 & 컴팩트 칩**: 반복 목록의 상태 칩은 `(N줄)` 없이 컴팩트 4단계(`Y`/`?`/`!`/`N` + 상세 툴팁)로 표시하고, 무채색 명도 차이 + 저채도 2색(`--accent`, `--status-warning`)을 `variables.css` 토큰·`color-mix()`로 표현합니다.
- 아이콘은 `currentColor` 단색 SVG, 대화상자·접기는 네이티브 `<dialog>`/`<details>`를 사용합니다.
- **4대 UX 상태 & 수치 정렬**: 목록·가사·다운로드 화면은 `Loading / Empty / Error / Success` 상태를 빠짐없이 처리하고, 타임스탬프·재생 시간·카운트 등 정렬이 중요한 숫자에는 `font-variant-numeric: tabular-nums` 사용을 권장합니다.

## 5. 문구
- 표준 용어 5종(`가사 자동 생성`/`가사 싱크 맞추기`/`AI 전사`/`AI 가사 보정`/`가사 텍스트`)을 지키고, 변경 후 [.agents/skills/ux-copy-audit/SKILL.md](../../.agents/skills/ux-copy-audit/SKILL.md)로 점검합니다.
