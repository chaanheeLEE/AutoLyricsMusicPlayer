# ALP 시니어 코드 리뷰 템플릿 (`code-review`)

기능 구현이나 리팩토링 직후, 스타일 취향 지적 대신 **ALP에서 실제로 장애나 회귀가 자주 나는 5개 영역**만 정밀 리뷰받을 때 사용합니다.

---

## 복붙용 프롬프트

```text
현재 작업 내용(git diff 또는 지정 커밋/파일)을 리뷰해줘.
사소한 코딩 스타일 취향 지적은 생략하고, 실제 버그·회귀 위험이 있는 항목만 심각도([P0 치명] / [P1 높음] / [P2 개선]) 순으로 보고해줘.
심각한 이슈가 없으면 억지 코멘트 없이 "심각한 이슈 없음"과 확인 범위를 보고해줘.

[ALP 중점 리뷰 5대 체크포인트]
1. 비동기 레이스 컨디션 & 상태 오염
   - 곡 빠른 연속 전환 시 selectionSeq / activeJobId 무효화가 await 전후에 빠지지 않았는가?
   - 작업 취소나 백그라운드 완료 후 원곡 캐시 저장 시 현재 선택된 곡 UI/버튼 상태·편집 모드를 덮어쓰지 않는가?
2. Electron 프로세스 경계 & 보안
   - contextIsolation 경계(preload.js ↔ src/main/ipc/)에 불필요한 권한을 노출하지 않았는가?
   - innerHTML 삽입 시 window.lyricsCore.escapeHtml 누락이 없는가?
   - API 키·로컬 사용자 경로가 로그/오류 메시지에 노출되지 않는가?
3. Windows 파일 경로·리소스·임시 파일 누수
   - 한글/공백/특수문자 경로, 파일 이동/유실·잠금 예외 처리가 안전한가?
   - 임시 파일(tmpAlignFile 등), 타이머(saveTimers/autoAnalyzeTimer), 이벤트 리스너가 실패·취소 경로에서도 정리되는가?
4. 렌더러 전역·DOM 계약 & 로컬 Python 사이드카 일관성
   - index.html/floating.html과 app.js 간 삭제·변경된 DOM ID나 미선언 식별자 참조(no-undef) 위험이 없는가? (check-renderer-globals.js, renderer-smoke.test.js)
   - Python(transcribe.py / forced_aligner.py)과 PyInstaller 배포 바이너리(transcribe.exe) 간 인자/임포트/CUDA→CPU(int8) 폴백 경로가 유지되는가?
5. 테스트 누락 & 표준 용어 일관성
   - shared(lyrics-core)와 렌더러/테스트 계약이 일치하고, 표준 UI 용어 5종을 벗어나지 않았는가?
   - 새로 추가된 분기(실패/취소/빈 입력/재시작 상태 복원)를 커버하는 단위·스모크 테스트가 있는가?

각 지적마다 [파일:라인], [왜 문제인가(재현 시나리오)], [구체적 수정안]을 함께 적어줘.
마지막에 아래를 반드시 포함해줘:
- 확인한 범위(diff/파일 목록) 및 직접 실행하지 않은 검증(미실행 항목·사유)
- 고위험 변경(preload.js/보안 설정, Gemini 외부 전송·API 키, selectionSeq/jobId 동시성, setup-binaries.js·CI) 포함 시 사람 검토 권고
```
