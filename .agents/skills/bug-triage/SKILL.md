---
name: bug-triage
description: ALP 실사용 버그나 UI·비동기·IPC·Python 오류의 근본 원인을 4계층으로 진단하고 회귀 테스트를 추가할 때 사용. "버그", "오류 원인", "안 돼요", "재현" 요청에 적용.
---

# bug-triage

> **권장 모드**: `High` | **전제**: 루트 [AGENTS.md](../../../AGENTS.md) 및 영역별 `AGENTS.md`

## 목표 & 범위 (Goal / Scope)
- 실사용 버그나 UI·동기화·프로세스 오류를 임시 땜질이 아닌 **근본 원인 확정 + 동일 패턴 전수 점검 + Red→Green 회귀 테스트**로 해결합니다.
- 증상·재현 절차·오류 메시지·화면 상태를 입력으로 받습니다.

## 제약 (Constraints)
- 기존 테스트를 삭제하거나 단언을 약화하지 않습니다.
- 테스트에서 외부 네트워크·유료 Gemini API·비결정 시간(`setTimeout`/`sleep`)·랜덤·사용자 `AppData`에 의존하지 않습니다.
- 수정은 근본 원인 해소에 필요한 최소 범위로 제한합니다.

## 실행 절차 (4단계)
1. **4계층 경계 추적 & 실행 프로브 (수정 전 원인 확정)**
   - **[Renderer DOM / 전역 / ARIA / CSS]**: `index.html`/`floating.html` ↔ `app.js` ↔ 모듈 간 삭제된 ID, 미선언 식별자(`ReferenceError`), 초기화 중단, `aria-*`↔JS 토글 미동기화, CSS 특이도/중괄호/오버플로우 충돌 확인.
   - **[Async / State / No-op]**: `selectionSeq`, `jobId`, **동일 트랙 후속 편집·삭제 리비전**, 연관 상태(`lyrics`/`lyricsSource`/`lastAlignmentQuality`/`syncReviewed`/`undoStack`) 원자성, 무변경·반올림·클램프 오판정, `saveTimers`/`localStorage` 복원·저장 타이밍 누락 확인.
   - **[IPC / Main]**: `preload.js` ↔ `src/main/ipc/*` 채널·인자·오류 처리(오류 삼킴 금지), Windows 한글/공백/드라이브 루트(`C:\`, `path.relative`)·파일 유실 처리 확인.
   - **[Sidecar / Bin]**: `ffmpeg` / Python(`transcribe.py`, `forced_aligner.py`, `vocal_separator.py`) ↔ PyInstaller(`bin/win32/transcribe.exe`) 환경 차이 및 `close` 직후 I/O 전 타이머 해제 확인.
   - 순수 함수나 경계 조건이 의심되면 추측하지 말고 읽기 전용 `node -e` 최소 실행 프로브로 재현을 확정합니다.
2. **동일 패턴 전수 점검**
   - 같은 파일 또는 형제 모듈에서 동일한 실수가 반복된 곳이 있는지 grep으로 함께 검색해 보고합니다.
3. **회귀 방지 테스트 선행 (Red → Green)**
   - 결정적 Promise 대역(`resolve`/`reject` 직접 제어)이나 최소 스텁으로 재현 테스트(`test/renderer-smoke.test.js`, `test/*.test.js`)를 먼저 작성해 실패(Red)를 확인한 뒤, 최소 범위 수정으로 통과(Green)를 확인합니다.
   - 이중 실패(복구 실패)·무변경(no-op)·경계값(동일 시각·이모지·`C:\`) 해당 시 함께 커버합니다.
4. **검증 및 사실 기반 보고**
   - `npm run check`, `npm test` (Python 수정 시 `python -m py_compile <파일>`) 실행 후 아래 4항목으로 사실만 보고합니다.

## 출력 형식 (4항목)
- **근본 원인**: `파일:라인` + 재현 조건(프로브 결과 포함)
- **형제 모듈 점검 결과**: 검색 대상 및 추가 발견 여부
- **수정 및 회귀 테스트**: 변경 파일 및 추가/보강 테스트 케이스
- **검증 결과**: 실행한 명령·실측 결과 / 미실행 항목 및 사유

## 완료 기준 & 중단/Re-plan 게이트
- **완료 기준**: 근본 원인이 재현(Red)→수정(Green)으로 증명되고, `npm run check`와 `npm test`가 통과하며, 4항목 보고가 완료됨.
- **중단/Re-plan 조건**: 재현이 2회 이상 실패하거나, 수정이 의도된 제품 정책 변경·대규모 리팩터링을 요구하거나, 예상 밖의 기존 테스트가 실패하면 작업을 멈추고 보고합니다.
