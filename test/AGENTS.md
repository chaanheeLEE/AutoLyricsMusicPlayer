# test/ 작업 지침

루트 [AGENTS.md](../AGENTS.md) 전제. 테스트는 `node --test`(내장 러너, 별도 프레임워크 추가 금지)로 실행합니다.

- 파일명은 `<대상>.test.js`, Python은 `<대상>_test.py`입니다.
- 버그 수정에는 재현 → 실패 → 수정 → 통과 순서의 **회귀 테스트**를 추가합니다 ([.agents/skills/bug-triage/SKILL.md](../.agents/skills/bug-triage/SKILL.md)).
- 순수 로직은 `src/shared/lyrics-core.js`를 직접 import해 테스트하고, Renderer 모듈은 DOM·`window.lyricsPlayer`를 최소 스텁으로 대체합니다(기존 `*-controller.test.js` 패턴 참고).
- 실제 네트워크·Gemini·Whisper 모델·사용자 `AppData`에 의존하지 않습니다. 임시 디렉터리를 쓰고 테스트 후 정리합니다.
- 단일 실행: `node --test test/<파일>.test.js`, 전체: `npm test` (PR 전 필수).
- 새 테스트가 시간·랜덤에 의존하면 고정값으로 주입해 결정적으로 만듭니다.
- **기존 테스트 보호**: 기존 실패 테스트를 삭제하거나 단언을 약화하지 않으며, 무의미한 커버리지용 테스트를 추가하지 않습니다.
- **구체적 단언**: `assert.ok(result)` 단독 같은 모호한 단언을 지양하고 구체적인 상태·값·예외를 검증합니다.
- **결정적 비동기 검증**: 비동기 순서·경합 테스트는 `setTimeout`/`sleep` 대신 `resolve`/`reject`를 직접 제어하는 Promise 대역을 사용합니다.
- **이중 실패 & 경계값 커버**: 실패 경로와 함께 이중 실패(복구 실패) 및 무변경(no-op)·경계값(동일 시각·이모지·드라이브 루트 `C:\`) 케이스를 함께 커버합니다.
