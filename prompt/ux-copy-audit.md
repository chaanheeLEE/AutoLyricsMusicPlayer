# ALP UI 문구·상태 전이 일관성 점검 템플릿 (`ux-copy-audit`)

새 기능 추가나 파이프라인·화면 개편 뒤, **표준 UI 용어 5종 이탈, 구버전 2단계 안내 문구, 한/영 혼재 메시지, 버튼·배지·온보딩 상태 불일치**를 한 번에 점검·정비할 때 사용합니다.

---

## 복붙용 프롬프트

```text
표준 UI 용어 5종(가사 자동 생성 / 가사 싱크 맞추기 / AI 전사 / AI 가사 보정 / 가사 텍스트) 및 화면 위계 규칙 기준으로
Renderer UI 문구와 상태 전이 일관성을 전수 점검해줘.

점검 대상:
- src/shared/lyrics-core.js (describeLyricsBadgeState, describeAnalysisButtonsState, describeMainCtaState, describeLibraryLyricsStatus)
- src/renderer/index.html (메인·편집 뷰·더보기 메뉴·설정·온보딩·모달)
- src/renderer/app.js
- src/renderer/modules/track-controller.js
- src/renderer/modules/lyrics-job-manager.js
- src/renderer/modules/lyrics-viewer.js
- src/renderer/modules/playlist-manager.js
- src/renderer/modules/plain-lyrics-modal.js
- src/renderer/modules/embed-manager.js
- src/renderer/modules/onboarding-manager.js
- src/renderer/modules/settings-view.js
- src/renderer/css/layout.css, src/renderer/css/playlist.css

코드를 바로 수정하지 말고 아래 3가지를 먼저 정리해서 보여줘.

1. 트랙 상태별 UI 매트릭스 표
   - 상태: [곡 미선택 / 가사 없음 / 가사 텍스트 보유 / 처리 중 / 싱크 완료 / 싱크 확인 필요 / AI 전사 완료 / AI 보정 완료 / 파일 유실]
   - 각 상태에서의: 상태 배지(#trackStatusBadge), 하단 상태 문구(#trackStatus), 메인 CTA(#mainPrimaryCtaBtn), 인라인/더보기 메뉴 동작
2. 불일치 및 구버전 잔재 목록 (파일·라인 명시)
   - 메인·편집·더보기·배지에 혼용된 비표준 용어('강제 정렬', '정밀 정렬', '정합', '평문', '받아쓰기', 불필요한 'Gemini' 직접 표기)
   - 한국어 UI 맥락에 어색하게 섞인 영어 상태/오류 문구 (HTML뿐 아니라 JS 코드에 박힌 문자열도 포함: `_setTrackStatus`/`setTrackStatusText`, `alert`/`alertFn`, `textContent` 대입, 에러 템플릿 리터럴의 `unknown error` 폴백. 대상 예: `lyrics-job-manager.js`, `embed-manager.js`, `app.js`, `shell-controls.js`, `floating.js`, `lyrics-core.js`. 모델명(`Whisper Small` 등)은 제외, 콘솔 로그·내부 예외 메시지는 사용자 비노출이면 제외, 문구를 바꾸면 `test/`의 문구 단언도 함께 갱신)
   - lyricsSource 판별 로직과 실제 출처(forced_align / gemini_align / whisper / user_plain 등)가 어긋나는 지점
   - '가사 편집' 단일 진입점(우측 상단 #navEditLyricsBtn)이나 저채도·단색 SVG 원칙에 어긋나는 요소
   - 좁은 폭(대기열 열림 포함)에서 툴바 2줄 팽창, 칩·버튼 보더 줄바꿈 변형, 배너 1줄 압착(2층 구조 미준수), 버튼 중복 강조 여부
   - 글로벌 헤더와 하위 뷰 간 중복 버튼('+ 음악 추가', '가사 편집'), 라이브러리↔대기열 정렬 기본값('추가된 순')·라벨 불일치, 목록 상태 칩의 '(N줄)' 잔재 또는 저채도 2색+명도 위계 위반
3. 최소 수정안 제안
   - 표준 용어에 맞춘 통일안 + 수정할 파일 목록 + 갱신해야 할 테스트 단언
```
