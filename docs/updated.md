# Updated — Auto Lyrics Player (ALP)

다음 릴리즈에 반영될 완료 업데이트 내역을 작성합니다. (이전 버전 이력은 [CHANGELOG.md](../CHANGELOG.md) 참고)

---

<!-- 다음 릴리즈 내역을 여기에 최신순으로 작성하세요 -->

## 2026-12-03 — v1.2.1 핫픽스 및 UX 마감
- **설정창 모델·CUDA 팩·보컬 분리 삭제 불가 버그 수정 (`model-settings-panel.js`, `lyrics-job-manager.js`, `plain-lyrics-modal.js`)**: 브라우저 네이티브 `confirm`/`alert` 바인딩 누락으로 발생하던 `TypeError: Illegal invocation` 오류를 수정해 모델/가속 팩/보컬 분리 모델 삭제가 정상 동작하도록 개선
- **저신뢰 싱크 안내 소실 및 캐시 출처 변질 수정 (`track-controller.js`, `lyrics-viewer.js`, `cache-manager.js`, `app.js`)**: 곡 재선택 시 `setOffset`의 불필요한 자동 재저장과 `metadata.source: "local"` 덮어쓰기를 제거해 다른 곡을 다녀와도 `forced_align` 출처 및 `싱크 확인 필요` 배지/배너가 유지되도록 수정하고, 사용자가 직접 `가사 편집`을 완료(`syncReviewed`)하거나 재분석하면 경고가 해제되도록 개선
- **저신뢰 싱크 복구 안내·`#trackStatus` 간결화 및 `AI 전사` → `AI 가사 보정` 연계 개선 (`lyrics-core.js`, `lyrics-job-manager.js`, `app.js`, `index.html`, `layout.css`)**: 안내 배너를 상단 문구·닫기 + 하단 액션 버튼의 2층 구조로 개편하고, 원인별 간결 문구와 보컬 분리 재시도·클라우드 AI 키 보유 시 `AI 전사 후 보정` 자동 연쇄 및 `AI 가사 보정` 유도 배너/CTA를 추가했으며, 좌측 `#trackStatus` 문구 2줄 압축·호버 `title` 동기화 및 `.player-pane` 불필요 스크롤바·곡 전환 시 앨범 흔들림(`scrollbar-gutter: stable`·`Playing`/`Paused` 중복 출력 제거)을 수정
- **라이브러리·대기열 툴바 레이아웃·상태 칩·정렬 기본값 및 용어 통일 (`index.html`, `playlist-manager.js`, `playlist.css`, `lyrics-core.js`, `cache-manager.js`, `lyrics-ipc.js`)**: 중복 `+ 음악 추가` 버튼 제거 및 툴바 10% 컴팩트 1줄 고정, 양쪽 정렬 기본값 `추가된 순`(`reset`)·`Clear`→`비우기` 통일, 테이블 보더 형태 고정 및 경량 일괄 캐시 조회 기반 단일 배경·저채도 글자색 3단계 컴팩트 가사 상태 칩(`Y`/`!`/`N` + 상세 툴팁) 적용
