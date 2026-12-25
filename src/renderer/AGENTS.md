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
- **접근성(a11y) 핵심 제약**: `div`/`span`을 클릭 버튼화하지 않고(`<button>` 사용) `:focus-visible` 아웃라인을 제거하지 않습니다. 아이콘 전용 버튼은 `aria-label`을 두고, 모달은 `ESC`/포커스 관리를 지원하며 상태는 색상 외 텍스트·아이콘을 병기합니다.

## 3. 비동기 경합
- 곡 전환·분석 작업 결과를 반영할 때 `selectionSeq`/`jobId`로 늦게 도착한 응답을 폐기합니다.
- 수동 편집 내용·`syncOffset`·`player_volume`을 갱신 로직이 덮어쓰지 않게 합니다.
- **중복 실행 방지 & 리스너·타이머 정리**: 비동기 작업 진행 중에는 `disabled` 또는 `jobId` 가드로 중복 트리거를 차단하고, 모달 재오픈 시 이벤트 리스너 중복 등록 및 `saveTimers`/`autoAnalyzeTimer` 누수를 방지합니다.

## 4. CSS
- 색상은 `css/variables.css`의 의미 토큰(`lyra`/`emerald` 듀얼 테마)만 사용하고 컴포넌트 CSS에 하드코딩하지 않습니다.
- 버튼·칩·배지는 `white-space: nowrap; flex-shrink: 0`, 1줄 툴바는 `flex-wrap: nowrap`, 다열 테이블은 `table-layout: fixed`를 지킵니다.
- 아이콘은 `currentColor` 단색 SVG, 대화상자·접기는 네이티브 `<dialog>`/`<details>`를 사용합니다.
- **4대 UX 상태 & 수치 정렬**: 목록·가사·다운로드 화면은 `Loading / Empty / Error / Success` 상태를 빠짐없이 처리하고, 타임스탬프·재생 시간·카운트 등 정렬이 중요한 숫자에는 `font-variant-numeric: tabular-nums` 사용을 권장합니다.

## 5. 문구
- 표준 용어 5종(`가사 자동 생성`/`가사 싱크 맞추기`/`AI 전사`/`AI 가사 보정`/`가사 텍스트`)을 지키고, 변경 후 [prompt/ux-copy-audit.md](../../prompt/ux-copy-audit.md)로 점검합니다.
