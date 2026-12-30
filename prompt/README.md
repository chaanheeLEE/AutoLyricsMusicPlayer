# ALP 프롬프트 라이브러리 (`prompt/`)

저장소에서 함께 관리되는 **ALP(Auto Lyrics Player) 실전 작업 프롬프트 모음**입니다.
공통 프로젝트 불변 원칙과 아키텍처·용어 기준은 루트의 [AGENTS.md](../AGENTS.md)가, 변경 불가 기술 결정(ADR)은 [docs/DECISIONS.md](../docs/DECISIONS.md)가 제공합니다.

---

## 1. 파일별 용도 한눈에 보기

| 파일 | 역할 | 언제 꺼내 쓰나? | 성격 |
| :--- | :--- | :--- | :--- |
| `feature-spec.md` | **기획·엣지 케이스 정의** | `v1.3.0`+ 새 기능 착수 전 상태 전이·예외·작업 단위를 먼저 고정할 때 | 실행 템플릿 |
| `bug-triage.md` | **4계층 버그 진단·회귀 테스트** | 실사용 버그나 UI·IPC·Python 오류의 근본 원인 파악 및 재발 방지 테스트를 추가할 때 | 실행 템플릿 |
| `refactor.md` | **리팩토링 전문 지침** | 구조 분리·모듈 분할(`playlist-manager.js` 등)을 단계별로 안전하게 진행할 때 | 기준 지침 |
| `role.md` | **최소 변경 규칙** | 과잉 설계 없이 최소 코드로 빠르게 패치할 때 | 규칙 프리셋 |
| `sync-benchmark.md` | **동기화 정확도 실험** | `eval-sync.js` 6트랙 벤치마크로 모델·정렬 개선 A/B 검증할 때 | 실행 템플릿 |
| `slop-audit.md` | **AI 슬롭 감사·걷어내기** | 죽은 분기·중복 폴백·1회성 래퍼·낡은 주석/CSS를 소배치 정리할 때 | 실행 템플릿 |
| `ux-copy-audit.md` | **UI 문구·상태 점검** | 기능 추가·화면 개편 후 표준 용어 5종과 버튼·배지·온보딩 일치 여부 점검할 때 | 실행 템플릿 |
| `code-review.md` | **ALP 시니어 코드 리뷰** | 구현 후 동시성·리비전·무변경·경계값·소비자 동기화·CSS/ARIA·PyInstaller 리뷰할 때 | 실행 템플릿 |
| `security-audit.md` | **보안·프라이버시 점검** | IPC·preload·XSS·외부 전송·API 키 노출을 `git diff` 또는 지정 범위에서 점검할 때 | 실행 템플릿 |
| `release-preflight.md` | **릴리즈·배포 전 점검** | 버전 업·`npm run build`·`CHANGELOG`/`README`/스크린샷/`todo-sync` 최종 점검할 때 | 실행 템플릿 |

---

> `bug-triage`, `slop-audit`, `code-review`, `release-preflight`는 `.agents/skills/`에 스킬로도 등록되어 있어, "버그 원인", "슬롭 감사/죽은 코드 정리", "diff 리뷰", "배포 전 점검" 같은 요청 시 자동으로 해당 파일을 따릅니다. 규칙의 원본은 이 `prompt/` 파일입니다.

---

## 2. 추천 작업 흐름

```text
  (공통 기준: 루트 AGENTS.md 자동 적용)

  [1. 설계 고정]  @prompt/feature-spec.md (+ 내장 /grill-me, /plan)
         ↓
  [2. 구현/수정]  @prompt/role.md (버그 수정 → @prompt/bug-triage.md · 정렬/STT → @prompt/sync-benchmark.md)
         ↓
  [3. 구조/슬롭]  @prompt/refactor.md → @prompt/slop-audit.md → @prompt/ux-copy-audit.md
         ↓
  [4. 검증/배포]  @prompt/code-review.md (+ @prompt/security-audit.md) → @prompt/release-preflight.md (+ 내장 /learn)
```

---

## 3. 바로 불러 쓰는 호출 예시

- **기능 착수 전 기획 정리**:
  `@prompt/feature-spec.md 와 @docs/todo.md 기준으로 "library / queue 데이터 모델 분리 및 복수 곡 LRC 일괄 내보내기" 명세부터 정리해줘.`
- **실사용 버그 근본 진단**:
  `@prompt/bug-triage.md 기준으로 [증상] 원인 진단하고 회귀 방지 테스트까지 추가해줘.`
- **리팩토링 전 AI 슬롭 감사**:
  `@prompt/slop-audit.md 기준으로 src/renderer/modules/playlist-manager.js 와 src/renderer/app.js 먼저 감사해줘.`
- **UI 문구·버튼 상태 점검**:
  `@prompt/ux-copy-audit.md 기준으로 현재 화면 문구/상태 전이가 표준 용어와 어긋난 곳이 있는지 점검해줘.`
- **변경 후 리뷰**:
  `@prompt/code-review.md 기준으로 현재 git diff 리뷰해줘.`
- **보안·프라이버시 점검**:
  `@prompt/security-audit.md 기준으로 src/main/preload.js 와 src/main/ipc/ 를 점검해줘.`
- **동기화·STT 모델 비교**:
  `@prompt/sync-benchmark.md 기준으로 Whisper base vs small 가사 싱크 정확도 A/B 실험해줘.`
- **릴리즈 전 최종 확인**:
  `@prompt/release-preflight.md 기준으로 다음 버전 배포 전 점검 체크리스트 실행해줘.`
