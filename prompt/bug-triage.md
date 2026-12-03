# ALP 버그 원인 진단 & 회귀 방지 템플릿 (`bug-triage`)

실사용 중 발견된 버그나 UI·동기화·프로세스 오류를 **임시 땜질이 아닌 근본 원인 파악 + 동일 패턴 전수 점검 + 재발 방지 테스트**로 처리할 때 사용합니다.

---

## 복붙용 프롬프트

```text
@AGENTS.md 기준으로 아래 버그/이상을 진단하고 회귀 방지 테스트까지 포함해 수정해줘.
증상: [여기에 재현 절차·오류 메시지·화면 증상 입력]

1. 4계층 경계 추적 (수정 전 원인 확정)
   - [Renderer DOM / 전역] index.html ↔ app.js ↔ 모듈 간 삭제된 ID, 미선언 식별자(ReferenceError), 초기화 중단, CSS 특이도/오버플로우 충돌 확인
   - [Async / State] selectionSeq, jobId, saveTimers, localStorage 복원/저장 타이밍 누락 확인
   - [IPC / Main] preload.js ↔ src/main/ipc/* 채널·인자·오류 처리 및 Windows 한글/공백 경로·파일 유실 처리 확인
   - [Sidecar / Bin] ffmpeg / Python(transcribe.py, forced_aligner.py) ↔ PyInstaller(bin/win32/transcribe.exe) 환경 차이 확인
2. 동일 패턴 전수 점검
   - 같은 파일 또는 형제 모듈에서 동일한 실수가 반복된 곳이 있는지 함께 검색해 보고
3. 회귀 방지 테스트 먼저 보강
   - 해당 버그를 재현할 수 있는 최소 테스트(test/renderer-smoke.test.js, scripts/check-renderer-globals.js, test/*)를 추가·보강한 뒤 최소 범위로 수정
4. 검증
   - npm run check, npm test (필요 시 py_compile / 실사용 재현 조건) 실행 후 사실만 보고
```
