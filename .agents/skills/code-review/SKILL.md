---
name: code-review
description: ALP 변경분(git diff)을 동시성·리비전·무변경(no-op)·경계값·소비자 동기화·IPC/CSS/ARIA·PyInstaller 관점에서 시니어 리뷰할 때 사용. "리뷰해줘", "diff 검토" 요청에 적용.
---

# code-review

`prompt/code-review.md`를 읽고 그 지침대로 현재 `git diff`(또는 지정 범위)를 리뷰하십시오. 단순 diff 정적 열람에 그치지 않고, 필요 시 `npm run check` 실행, diff 밖 소비자 검색(grep), 순수 함수/경계값 `node -e` 읽기 전용 프로브로 회귀를 검증하십시오. 보안 관련 변경이면 `prompt/security-audit.md`도 함께 적용합니다. 이 파일에는 규칙을 복제하지 않습니다.
