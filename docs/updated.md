# Updated — Auto Lyrics Player (ALP)

다음 릴리즈에 반영될 완료 업데이트 내역을 작성합니다. (이전 버전 이력은 [CHANGELOG.md](../CHANGELOG.md) 참고)

---

<!-- 다음 릴리즈 내역을 여기에 최신순으로 작성하세요 -->

### 보안·프라이버시
- **외부 웹 폰트 CDN 완전 제거 및 렌더러 CSP 강화**: `variables.css`의 `cdn.jsdelivr.net` `@import`/`@font-face` 요청을 제거하고 `index.html`·`floating.html` CSP를 `style-src 'self' 'unsafe-inline'; font-src 'self' data:`로 축소해 기본 오프라인 프라이버시를 강화했습니다. 프리셋 라벨을 Windows 시스템 폰트 우선으로 정리하고, 사용자 로컬 폰트 파일 직접 등록은 향후 과제로 `docs/todo.md`에 등록했습니다.
- **IPC 경로 검증·원자적 태그 저장·다운로드 무결성 강화**: 원본 음원 보호용 3단계 백업 교체(`replaceFileSafely`), `modelId`/`cacheKey` 경로 이탈 차단, HTTPS 강제 및 CUDA 팩 `SHA256SUMS.txt` 검증·허용 DLL 화이트리스트 압축 해제, `sandbox: true` 및 외부 탐색 차단, `escapeHtml` 기반 XSS 방어, 에러 메시지 스택/API 키 마스킹을 적용했습니다.

### 수정
- **DEV 일괄 정렬 작업 격리 및 편집 보호**: `devBatchJobId`/`devBatchProgressCallback`을 일반 `activeJobId`와 분리하고, 편집 모드 중인 활성 곡 덮어쓰기 방지·중복 클릭 차단·`cacheKey` 미정의 비교 오류를 수정했습니다.
- **Main 프로세스 생명주기·FFmpeg·Python 폴백 안정화**: `before-quit` 시 `shutdownAll()` 정리, FFmpeg 추출 상한/타임아웃 및 실패 결과 미캐시, Python 실행·종료 처리 및 CUDA→CPU 폴백, `forced_aligner.py` 단조 Soft-Skip 및 토큰 클램프, `setup-binaries.js` `--collect-all onnxruntime` 번들링을 보강했습니다.
- **Renderer 비동기 경합·저장 용량·단축키 누수 방지**: `localStorage`에서 Base64 `albumArt` 제외, 단축키 캡처 리스너 누수 및 폼 원복 보강, 분석 완료·캐시 삭제 시 활성 작업 가드, 가사 텍스트 모달에서 싱크 맞추기 성공 전 기존 싱크 가사 보존을 적용했습니다.

### 정리
- **미사용 코드·테마 토큰·접근성 정비**: 중복·미사용 CSS/JS 정리, 하드코딩 색상의 `variables.css` 토큰 및 `color-mix()` 치환, `#trackStatus` 및 커스텀 폰트 입력 스타일 복원, 볼륨 아이콘 `<button>` 전환과 `:focus-visible` 복원 및 이전/다음 곡 툴팁을 정비했습니다.
