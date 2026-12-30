---
name: code-review
description: ALP 변경분(git diff)을 동시성·리비전·무변경(no-op)·경계값·소비자 동기화·IPC/CSS/ARIA·PyInstaller 관점에서 시니어 리뷰할 때 사용. "리뷰해줘", "diff 검토" 요청에 적용.
---

# code-review

> **권장 모드**: `High` | **전제**: 루트 [AGENTS.md](../../../AGENTS.md) 및 영역별 `AGENTS.md`

## 목표 & 범위 (Goal / Scope)
- 스타일 취향 지적은 생략하고, 실제 버그·회귀 위험이 있는 항목만 심각도(`[P0 치명]` / `[P1 높음]` / `[P2 개선]`) 순으로 보고합니다.
- 보안 관련 변경이 포함되면 [security-audit](../security-audit/SKILL.md)도 함께 적용합니다.
- 심각한 이슈가 없으면 억지 코멘트 없이 "심각한 이슈 없음"과 확인 범위를 보고합니다.

## 제약 (Constraints)
- 리뷰 단계에서는 사용자 승인 없이 코드를 수정하지 않습니다.
- 재현되거나 코드 경로상 확정된 결함만 보고합니다.

## 실행 절차 (3단계 프로토콜 + 7대 체크포인트)

### 3단계 실행 프로토콜
1. **기초 정적 확인**: 가능하면 `npm run check`(JS/CSS 구문 + 렌더러 전역) 및 관련 `node --test` 결과를 기준으로 삼고, 미실행 시 사유를 남깁니다.
2. **diff 밖 교차 추적(Blast Radius)**: diff에서 상태값(Enum)·설정 키·캐시 필드·DOM/ARIA 속성·공유 함수 시그니처가 바뀌면, 저장소 전체에서 소비자(`safeKind`, `switch`, `settings-view`, `shell-controls`, `undoStack` 등)를 검색해 누락을 확인합니다.
3. **가설 실행 프로브(Probe) & 변경 전후 대조**: 순수 함수(`lyrics-core.js`, 정렬·파서·경로 검증)나 비동기 경합 의심 지점은 추측만 하지 말고, 필요 시 읽기 전용 `node -e` 최소 재현으로 경계 입력(동일 시각, 빈 배열, 이모지, `C:\`, 보류 Promise 등)의 변경 전후 회귀를 확인합니다.

### ALP 중점 리뷰 7대 체크포인트
1. **비동기 동시성·세대(Revision)·연관 상태 원자성**
   - 곡 빠른 연속 전환(`selectionSeq` / `activeJobId`)뿐 아니라 동일 트랙 내 후속 편집·재작업 리비전이 `await` 전후로 보호되는가? (`isEditing` 불리언 단독 체크로 완료·저장된 수동 편집을 놓치지 않는가?)
   - 결합된 상태(`lyrics` · `lyricsSource` · `lastAlignmentQuality` · `syncReviewed` · `undoStack`/스냅샷)가 원자적으로 갱신·초기화되며, 실패·취소 경로에서 기존 상태가 일관되게 보존/롤백되는가?
   - 외부 프로세스/작업 종료(`close` 등) 직후 후속 디스크 캐시 I/O 진입 전에 타임아웃 타이머를 해제하는가?
2. **무변경(No-op)·표시 정밀도·실제 변화 판정**
   - 편집기 열기→무변경→저장/닫기(no-op) 라운드트립이 가사 텍스트 원문 캐시·원본 타임스탬프·미해결 상태를 건드리지 않는가?
   - 반올림 표시(`0:12.3`)나 클램프(`0`에서 `-0.1`)처럼 실제 전후 값이 변하지 않은 경우에 수정·삭제·`syncResolved`/`syncReviewed` 승격이 트리거되지 않는가?
3. **순수 로직 불변식·경계값·외부 포맷 & 오류 전파**
   - 동일 시작 시각 인접 줄의 삽입/분할 후 정렬 순서 보존, 0번 인덱스/초기 선택 조합 off-by-one, 중복 키 입력 순서(`null` vs 유효 매칭 우선), UTF-16 서로게이트 쌍(이모지) 분할 경계가 안전한가?
   - `ffmetadata` 섹션(`[CHAPTER]`/`[STREAM]` 앞 전역 삽입) 등 외부 파일/프로토콜 포맷 사양을 깨지 않는가?
   - `catch` 후 로그만 남기고 정상 반환(오류 삼킴)해 호출부가 성공 집계(`summary.synced`)나 완료 UI 갱신을 잘못 수행하지 않는가?
4. **Enum·설정 스키마 확장 & 마이그레이션 충돌**
   - 새 상태값/Enum 추가 시 모든 소비자의 허용 목록(`safeKind`)·렌더링 분기·CSS 클래스가 전수 동기화됐는가?
   - 신규 기본값(단축키 등) 병합 시 구버전 사용자 설정과의 중복 충돌 및 고정 예약키(`Delete` 등)와 설정 캡처 UI 간 우선순위 계약이 일치하는가?
5. **Electron 프로세스 경계·보안 & Windows 경로/리소스**
   - `contextIsolation` 경계(`preload.js` ↔ `src/main/ipc/`) 권한 노출, `innerHTML`의 `window.lyricsCore.escapeHtml`, API 키·로컬 사용자 경로의 로그/오류 노출 여부.
   - 한글/공백/특수문자 경로, 드라이브 루트(`C:\`)에서 `path.sep` 중복 없는 `path.relative` 하위 경로 검사, 임시 파일(`tmpAlignFile` 등)·타이머·리스너의 실패/취소 정리 여부.
6. **렌더러 DOM/ARIA·CSS & 로컬 Python 사이드카 일관성**
   - `index.html`/`floating.html`과 JS 간 삭제·변경된 DOM ID나 미선언 식별자 참조(`check-renderer-globals.js`, `renderer-smoke.test.js`), 추가·변경된 `aria-*` 속성과 JS 토글 상태 동기화, CSS 중괄호/선택자 블록 정합성(`npm run check`).
   - Python(`transcribe.py` / `forced_aligner.py`)과 PyInstaller 배포 바이너리(`transcribe.exe`) 간 인자/임포트/CUDA→CPU(int8) 폴백 경로가 유지되는가?
7. **테스트 결정성·문서 정합성·표준 용어**
   - `shared`(`lyrics-core`)와 렌더러/테스트 계약이 일치하고, 표준 UI 용어 5종을 벗어나지 않았는가?
   - 새로 추가된 분기(실패/취소/이중 실패(복구 실패)/빈 입력/재시작 상태 복원) 테스트가 있으며, 경합 테스트가 임의 `setTimeout` 대기 대신 결정적 Promise 신호를 사용하는가?
   - 함께 수정된 문서(`docs/ARCHITECTURE.md` 등)의 동작 설명이 실제 메모리·재로드 동작과 어긋나거나 과장되지 않았는가?

## 출력 형식 & 검증
- 각 지적마다 `[심각도]`, `[파일:라인]`, `[왜 문제인가(재현 시나리오)]`, `[구체적 수정안]`을 함께 작성합니다.
- 마지막에 반드시 아래를 포함합니다:
  - 확인한 범위(diff/파일 목록) 및 직접 실행하지 않은 검증(미실행 항목·사유)
  - 고위험 변경(`preload.js`/보안 설정, Gemini 외부 전송·API 키, `selectionSeq`/`jobId` 동시성, `setup-binaries.js`·CI) 포함 시 사람 검토 권고

## 완료 기준 & 중단/Re-plan 게이트
- **완료 기준**: 3단계 프로토콜과 7대 체크포인트를 대상 diff에 적용하고, 확인 범위·미실행 검증·고위험 변경 여부를 빠짐없이 보고함.
- **중단/Re-plan 조건**: diff 범위가 모호하거나, 실제 코드에 없는 동작을 가정해야 하거나, 설계 변경이 필요한 `P0` 결함을 발견하면 수정하지 말고 사용자에게 보고하고 방향을 확인합니다.
