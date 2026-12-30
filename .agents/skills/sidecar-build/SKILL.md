---
name: sidecar-build
description: ALP Python 사이드카(transcribe.py, forced_aligner.py, vocal_separator.py) 수정·의존성 변경·PyInstaller 번들링·CUDA→CPU 폴백을 점검할 때 사용. "transcribe.py", "forced_aligner", "vocal_separator", "PyInstaller", "사이드카", "CUDA 폴백" 요청에 적용.
---

# sidecar-build

> **권장 모드**: `High` | **전제**: 루트 [AGENTS.md](../../../AGENTS.md), [src/main/AGENTS.md](../../../src/main/AGENTS.md), [docs/DECISIONS.md](../../../docs/DECISIONS.md) (ADR-003·006)

## 목표 & 범위 (Goal / Scope)
- `src/main/services/*.py` 수정·모듈 분할·의존성 변경 시 Node↔Python 계약, PyInstaller 패키징 수집 범위, CUDA→CPU(`int8`) 폴백, 빌드 필요 여부를 빠짐없이 점검합니다.

## 제약 (Constraints)
- `ffprobe.exe`를 번들링하거나 호출하지 않습니다(`ffmpeg -f ffmetadata` 사용).
- **사전 승인 없이 대용량 빌드(`npm run build`)나 CUDA/모델 다운로드를 실행하지 않습니다.**
- `scripts/setup-binaries.js` 또는 `.github/workflows/*.yml` 변경은 고위험 변경이므로 사람 검토 권고를 명시합니다.

## 실행 절차 (5단계)
1. **Python 문법 & 단위 테스트**
   - 수정된 모든 파일에 `python -m py_compile <파일경로>` 실행.
   - 관련 Python 테스트(`test/forced_aligner_test.py` 등) 실행 여부 확인 및 결과 기록.
2. **Node ↔ Python 계약 대조**
   - `src/main/services/transcription-worker.js` 및 호출 IPC 핸들러와 CLI 인자, stdout/stderr JSON 라인 프로토콜, 진행률 이벤트 필드, 에러/종료 코드가 일치하는지 확인.
   - 취소·앱 종료(`shutdownAll`) 시 자식 프로세스와 임시 파일이 누수 없이 정리되는지 확인.
3. **패키징·수집 범위 대조**
   - 신규 import·파일·리소스가 아래에 누락 없이 반영됐는지 확인:
     - `scripts/setup-binaries.js` (PyInstaller `--onefile`, `--collect-all`, hidden-import)
     - `package.json` (`build.asarUnpack`, `build.extraResources`)
     - `scripts/copy-nvidia-dlls.py` (CUDA DLL 변경 시)
4. **Windows & 폴백 환경 호환성**
   - 한글/공백/특수문자 경로, 드라이브 루트(`C:\`), CUDA 미설치/실패 시 CPU(`int8`) 자동 폴백, 개발 모드↔배포 `bin/win32/transcribe.exe` 경로 분기 확인.
5. **로컬 빌드 필요 여부 판정**
   - `transcribe.py`, `forced_aligner.py`, `vocal_separator.py`, `scripts/setup-binaries.js`, `package.json` 빌드 설정이 바뀌었다면 PR 전 `bin/win32/transcribe.exe` 재빌드 및 `npm run build` 필요 여부를 명시합니다(정렬/STT 정확도 변경이면 [sync-benchmark](../sync-benchmark/SKILL.md) 병행 안내).

## 출력 형식
- 점검 항목 표(`항목 | 상태(통과/주의/조치 필요/미실행) | 근거`) · Node↔Python 계약 변경 요약 · `npm run build` 필요 여부 및 실행 명령.

## 완료 기준 & 중단/Re-plan 게이트
- **완료 기준**: 5단계 전 항목 점검 결과와 실제 실행한 `py_compile`/테스트 결과(및 `미실행` 사유), `npm run build` 필요 판정이 보고됨.
- **중단/Re-plan 조건**: Python 의존성 추가(번들 크기 증가·라이선스 비호환 위험)나 `bin/win32/transcribe.exe` 프로토콜 호환 파괴가 필요하면 먼저 사용자 승인을 받습니다.
