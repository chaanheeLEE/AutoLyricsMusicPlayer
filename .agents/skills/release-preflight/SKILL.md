---
name: release-preflight
description: ALP 버전 업·배포·PR 직전에 npm run check/test/build, CHANGELOG·한/영 README·스크린샷·문서 드리프트·todo-sync를 최종 점검할 때 사용. "릴리즈", "배포 전 점검", "버전 올려", "PR 전 확인" 요청에 적용.
---

# release-preflight

> **권장 모드**: `Medium~High` | **전제**: 루트 [AGENTS.md](../../../AGENTS.md) 섹션 4

## 목표 & 범위 (Goal / Scope)
- `v1.x.y` 버전 PR을 `develop` → `main`으로 올리기 전, 정적/단위 검사·사이드카 바이너리·릴리즈 노트·투두·한/영 README·문서 드리프트·로컬 빌드·작업 트리 위생을 빠짐없이 점검합니다.

## 제약 (Constraints)
- **커밋·푸시·PR 생성·태그·유료 API 호출·대용량 빌드(`npm run build`)는 사용자의 명시적 승인 없이 실행하지 않습니다.**
- 실패하거나 실행하지 않은 검사를 통과로 간주하지 말고, `미실행` 항목과 사유를 정확히 남깁니다.

## 실행 절차 (4대 점검 체크리스트)
1. **정적 검사 & 테스트 (실측 수치 보고)**
   - `npm run check` (전체 JS/CSS 구문 검사 + `scripts/check-renderer-globals.js` 렌더러 전역 `no-undef` 검사)
   - `npm test` (`node --test` 전체 통과)
   - Python 파일(`src/main/services/*.py`) 수정 시 `python -m py_compile <파일>` 확인
   - 새로 만든 렌더러 JS 모듈이 `index.html`/`floating.html`에 누락 없이 포함됐는지 확인
2. **Python 사이드카 / 패키징 & 로컬 빌드 확인**
   - `git diff` 상 Python 서비스(`transcribe.py`, `forced_aligner.py`, `vocal_separator.py` 등)가 수정·추가됐다면 [sidecar-build](../sidecar-build/SKILL.md) 기준으로 `scripts/setup-binaries.js`와 `bin/win32/transcribe.exe` 재빌드 필요 여부 확인
   - 버전 업·빌드·바이너리·워크플로우 변경 PR이라면 승인 후 `npm run build` 실행 → `dist/AutoLyricsPlayer Setup <version>.exe` 생성(exit code 0) 확인
3. **릴리즈 노트, todo, 한/영 README & 문서 드리프트 점검**
   - `node scripts/release-notes.js check`
   - `npm run todo:check` (`docs/todo.md` ↔ `docs/updated.md` / `CHANGELOG.md`)
   - 버전 업 PR인 경우: `package.json`·`package-lock.json` 버전업, `CHANGELOG.md` 아카이빙, `docs/updated.md` 초기화 상태 확인
   - **`README.md` 및 `README.en.md`**(버전 표기·주요 기능·UI 용어·개발자 명령어) 동시 최신화 여부, 눈에 띄는 UI 변경 시 `src/assets/app.png` 스크린샷 갱신 필요 여부 점검
   - 문서↔코드 드리프트 점검: `AGENTS.md`, 영역별 `AGENTS.md`, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, `.agents/skills/*/SKILL.md` 내 파일명·모듈명·벤치마크 기준선이 현재 코드와 어긋나지 않는지 확인
4. **작업 트리 위생 점검**
   - `git status --short`로 의도치 않은 임시 파일·로컬 전용 파일(`out/`, `benchmark/`, `.env*`, `*.log` 등) 혼입 여부 보고

## 출력 형식
- `[통과 / 주의 / 조치 필요 / 미실행]` 표: `점검 항목 | 상태 | 실측 결과 및 근거`
- 고위험 변경 포함 시 사람 검토 권고 및 사용자가 다음에 실행할 명령 목록.

## 완료 기준 & 중단/Re-plan 게이트
- **완료 기준**: 4대 체크리스트 전 항목이 표에 근거와 함께 기록되고, 차단 이슈(실패/`조치 필요`) 유무가 명확히 정리됨.
- **중단/Re-plan 조건**: `npm run check`/`npm test`/`release-notes.js check`/`todo:check` 실패나 의도치 않은 `.env*`·산출물 혼입을 발견하면 자동 수정·커밋하지 말고 `조치 필요`로 보고합니다.
