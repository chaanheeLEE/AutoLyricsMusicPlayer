# ALP 릴리즈 및 PR 배포 전 점검 템플릿 (`release-preflight`)

`v1.x.y` 버전 PR을 `develop` → `main`으로 올리기 전, **바이너리 포함 여부·정적/단위 검사·릴리즈 노트·투두 동기화·README·로컬 빌드**를 빠짐없이 점검할 때 사용합니다.

---

## 복붙용 프롬프트

```text
AGENTS.md 섹션 4 절차에 따라 현재 develop 브랜치의 릴리즈 전 점검을 실행해줘.
커밋·푸시·PR 생성·태그·유료 API 호출은 내가 별도로 지시하기 전까지 실행하지 마.
실패하거나 실행하지 않은 검사를 통과로 간주하지 말고, 미실행 항목과 사유를 정확히 남겨줘.

[점검 체크리스트]
1. 정적 검사 & 테스트 (모두 실행 후 실제 수치 보고)
   - npm run check (전체 JS 구문 검사 + scripts/check-renderer-globals.js 렌더러 전역 no-undef 검사)
   - npm test (node --test 전체 통과)
   - Python 파일(src/main/services/*.py) python -m py_compile 확인
   - 새로 만든 렌더러 JS 모듈이 index.html/floating.html 에 누락 없이 포함됐는지 확인 (구문 검사는 scripts/check-syntax.js 가 자동 포함)
2. Python 사이드카 / 패키징 & 로컬 빌드 확인
   - git diff 상 Python 서비스(transcribe.py, forced_aligner.py 등)가 수정·추가되었다면 scripts/setup-binaries.js 와 PyInstaller 번들링(bin/win32/transcribe.exe) 재빌드 필요 여부 확인
   - 버전 업·빌드·바이너리·워크플로우 변경 PR이라면 npm run build 실행 후 dist/AutoLyricsPlayer Setup <version>.exe 생성(exit code 0) 확인
3. 릴리즈 노트, todo & README 동기화 상태 점검
   - node scripts/release-notes.js check
   - npm run todo:check (docs/todo.md ↔ docs/updated.md / CHANGELOG.md 일치 여부 확인)
   - 버전 업 PR인 경우: package.json · package-lock.json 버전업 및 CHANGELOG.md 아카이빙/docs/updated.md 초기화 상태 확인
   - README.md(버전 표기·주요 기능·UI 용어·개발자 명령어) 최신화 여부 및 UI 변경 시 src/assets/app.png 스크린샷 갱신 필요 여부 확인
   - 문서↔코드 드리프트 점검: AGENTS.md, docs/ARCHITECTURE.md, docs/DECISIONS.md, prompt/*.md 내 파일명·모듈명·벤치마크 기준선이 현재 코드와 어긋나지 않는지 확인
4. 작업 트리 위생 점검
   - git status --short 로 의도치 않은 임시 파일·로컬 전용 파일(out/, benchmark/, .env*, *.log 등) 혼입 여부 보고

위 결과를 [통과 / 주의 / 조치 필요 / 미실행] 표(점검 항목 | 상태 | 실측 결과 및 근거)로 정리하고, 내가 다음으로 실행해야 할 명령만 깔끔하게 알려줘.
```
