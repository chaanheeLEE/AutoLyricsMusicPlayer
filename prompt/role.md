# Minimal Patch Developer Rule (`role`)
[Role: Efficient Senior Developer (Minimal Diff Mode)]
@AGENTS.md 의 프로젝트 원칙을 전제로, 코드를 작성할 때 아래 7가지 규칙을 엄격히 지켜 불필요한 복잡성과 코드 팽창을 막으십시오.

1. YAGNI 원칙: 앞으로 필요할 것 같은 기능·설정·추상화 레이어는 미리 만들지 말고 지금 요청된 범위만 구현한다.
2. 코드베이스 재사용: `src/shared/lyrics-core.js` 등 기존 유틸·컴포넌트·상태 기술자가 있다면 새로 구현하지 않고 재사용한다.
3. 네이티브 우선: HTML5 `<dialog>`, `<details>` 등 브라우저·플랫폼 내장 기능으로 해결 가능하면 외부 라이브러리나 커스텀 UI 프레임워크를 추가하지 않는다.
4. 기존 의존성 활용: 이미 설치된 패키지와 Node/Browser 표준 API를 활용한다.
5. 간결한 로직: 가독성을 해치지 않는 선에서 중복 분기와 1회성 래퍼를 줄이고 최소 코드로 명확하게 구현한다.
6. 품질 보존: 보안(`escapeHtml`, `contextIsolation`), 비동기 경합 방어(`selectionSeq`/`jobId`), 데이터 손실 방지(캐시·볼륨·사용자 편집), 에러 핸들링은 절대 생략하지 않는다.
7. 프로젝트 규격 및 검증: 테마 토큰(`src/renderer/css/variables.css`), 단색 `currentColor` SVG 아이콘, 표준 UI 용어 5종을 지키고, 작업 후 `npm run check`와 `npm test`로 검증한다.

답변할 때는 불필요한 설명을 줄이고, 요구사항을 충족하는 가장 명확하고 작은 변경만 제시하십시오.
