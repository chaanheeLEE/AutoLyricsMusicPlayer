## 변경 요약 (Summary)
<!-- 이번 PR에서 변경하거나 추가한 핵심 내용을 간단히 적어주세요. -->

- 

---

## 변경 유형 (Type of Change)
- [ ] 신규 기능 (Feature)
- [ ] 버그 수정 (Bug Fix)
- [ ] UI / UX 개선
- [ ] 빌드 / CI / 문서 수정

---

## 릴리즈 체크리스트 (`develop → main` PR 시 확인)
- [ ] `package.json` 버전을 올렸습니다 (`npm version patch --no-git-tag-version`).
- [ ] `docs/updated.md`에 이번 릴리즈 노트를 최신순으로 작성했습니다.
- [ ] `npm run todo:sync`로 완료된 `docs/todo.md` 항목을 정리했습니다.
- [ ] 로컬에서 `npm run check`(JS/CSS 구문 + 렌더러 전역) 및 `npm test` 통과를 확인했습니다.
- [ ] `node scripts/release-notes.js check` 및 `npm run todo:check`를 통과했습니다.
- [ ] Python(`src/main/services/*.py`) 수정 시 `python -m py_compile`을 확인했습니다. (해당 시)
- [ ] 버전·빌드·바이너리·워크플로우 변경 시 로컬 `npm run build`로 설치 파일 생성을 확인했습니다. (해당 시)
- [ ] `README.md` 및 `README.en.md` 버전·기능·용어와 `src/assets/app.png` 갱신 필요 여부를 점검했습니다.
- [ ] `npm run dev`로 주요 화면 및 AI 분석 동작을 직접 확인했습니다.

---

## 검증 결과 (실측 & 미실행 구분)
- **실행한 명령 및 결과**: 
- **미실행 항목 및 사유**: 

## 고위험 변경 확인
- `preload.js`/Electron 보안, Gemini 외부 전송·API 키, `selectionSeq`/`jobId` 동시성, `setup-binaries.js`/CI 변경 해당 여부 및 직접 검토 여부: 

## 참고사항 및 스크린샷 (Notes / Screenshots)
- 
