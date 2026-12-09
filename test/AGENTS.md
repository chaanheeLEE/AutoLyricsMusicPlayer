# test/ 작업 지침

루트 [AGENTS.md](../AGENTS.md) 전제. 테스트는 `node --test`(내장 러너, 별도 프레임워크 추가 금지)로 실행합니다.

- 파일명은 `<대상>.test.js`, Python은 `<대상>_test.py`입니다.
- 버그 수정에는 재현 → 실패 → 수정 → 통과 순서의 **회귀 테스트**를 추가합니다 ([prompt/bug-triage.md](../prompt/bug-triage.md)).
- 순수 로직은 `src/shared/lyrics-core.js`를 직접 import해 테스트하고, Renderer 모듈은 DOM·`window.api`를 최소 스텁으로 대체합니다(기존 `*-controller.test.js` 패턴 참고).
- 실제 네트워크·Gemini·Whisper 모델·사용자 `AppData`에 의존하지 않습니다. 임시 디렉터리를 쓰고 테스트 후 정리합니다.
- 단일 실행: `node --test test/<파일>.test.js`, 전체: `npm test` (PR 전 필수).
- 새 테스트가 시간·랜덤에 의존하면 고정값으로 주입해 결정적으로 만듭니다.
