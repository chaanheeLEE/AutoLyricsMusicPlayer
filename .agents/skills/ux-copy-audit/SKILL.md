---
name: ux-copy-audit
description: ALP Renderer UI 문구·표준 용어 5종·4단계 상태 칩·한/영 혼재·레이아웃·ARIA 상태 일관성을 전수 점검할 때 사용. "UI 문구 점검", "표준 용어 확인", "상태 배지 점검", "한영 혼재 확인" 요청에 적용.
---

# ux-copy-audit

> **권장 모드**: `Low~Medium` | **전제**: 루트 [AGENTS.md](../../../AGENTS.md) 섹션 3 및 [src/renderer/AGENTS.md](../../../src/renderer/AGENTS.md)

## 목표 & 범위 (Goal / Scope)
- 새 기능 추가·화면 개편 후 **표준 UI 용어 5종**, **4단계 상태 칩(`Y`/`?`/`!`/`N`)**, 한/영 혼재 메시지, 배너/좁은 폭 레이아웃, `aria-*` 상태 일관성을 전수 점검합니다.
- **점검 영역 (파일 하드코딩 금지 — 현재 구조 기준 탐색)**:
  - `src/shared/lyrics-core.js` (상태·배지·버튼·CTA 기술자)
  - `src/renderer/*.html` (`index.html`, `floating.html`)
  - `src/renderer/app.js`, `src/renderer/floating.js`
  - `src/renderer/modules/*.js`
  - `src/renderer/css/*.css`

## 제약 (Constraints)
- **2단계 게이트**: 1단계에서는 코드를 수정하지 않고 매트릭스·불일치 목록·최소 수정안을 보고합니다.
- 모델명(`Whisper Small` 등)과 사용자 비노출 콘솔 로그/내부 예외 메시지는 한/영 혼재 지적에서 제외합니다.

## 실행 절차 (3단계 점검)
1. **트랙 상태별 UI 매트릭스 정리**
   - 상태: `[곡 미선택 / 가사 없음 / 가사 텍스트 보유 / 처리 중 / 싱크 완료 / 싱크 확인 필요(?·!) / AI 전사 완료 / AI 보정 완료 / 파일 유실]`
   - 열: 상태 배지(`#trackStatusBadge`), 하단 상태 문구(`#trackStatus`), 메인 CTA(`#mainPrimaryCtaBtn`), 인라인/더보기 메뉴 동작.
2. **불일치 및 구버전 잔재 전수 검색 (`파일:라인`)**
   - 비표준 용어 혼용: `강제 정렬`, `정밀 정렬`, `정합`, `평문`, `받아쓰기`, 불필요한 `Gemini` 직접 표기
   - 한국어 UI에 어색하게 섞인 영어 상태/오류 문구(`_setTrackStatus`/`setTrackStatusText`, `alert`/`alertFn`, `textContent` 대입, `unknown error` 폴백 등)
   - `lyricsSource` 판별 로직과 실제 출처(`forced_align`/`gemini_align`/`whisper`/`user_plain` 등) 불일치
   - 글로벌 헤더 중복 버튼(`+ 음악 추가`, `가사 편집`), 라이브러리↔대기열 정렬 기본값(`추가된 순`)·라벨 불일치, 상태 칩 `(N줄)` 잔재, 저채도 2색+명도 위계 위반
   - 좁은 폭(대기열 열림 포함) 툴바 2줄 팽창, 칩·버튼 보더 줄바꿈, 배너 2층 구조 미준수, 버튼 중복 강조, `aria-expanded` 등 ARIA 속성과 JS 토글 미동기화
3. **최소 수정안 제시**
   - 표준 용어 통일안 + 수정 대상 파일 목록 + 함께 갱신할 `test/` 문구 단언 목록.

## 출력 형식
- ① 트랙 상태별 UI 매트릭스 표 → ② 불일치 목록(`파일:라인 | 유형 | 현재 문구/동작 | 개선안`) → ③ 최소 수정안 및 영향 테스트 단언.

## 완료 기준 & 중단/Re-plan 게이트
- **완료 기준**: 위 3개 섹션이 실제 코드 근거(`파일:라인`)와 함께 코드 수정 없이 보고됨.
- **중단/Re-plan 조건**: 표준 용어 정의 자체를 바꾸거나 기존 상태 전이 정책을 변경해야 하는 항목은 사용자 승인 전까지 보류합니다.
