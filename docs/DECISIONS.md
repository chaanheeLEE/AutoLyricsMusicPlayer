# Architecture Decision Records (ADR) — ALP

프로젝트 전역에서 유지하는 변경 불가 아키텍처·기술 결정을 기록합니다.

## Agent Rule
- 리팩터링이나 구조 변경 전 반드시 이 문서를 확인합니다.
- 상태가 `Accepted`인 결정을 임의로 되돌리거나 대체하지 않습니다. 변경이 필요하면 근거와 트레이드오프를 정리해 사용자에게 먼저 제안하고 승인을 받습니다.
- 정렬 알고리즘·모델 정량 실험 ADR(ADR-01~05)은 단일 출처 유지를 위해 [docs/sync-benchmark.md](./sync-benchmark.md#4-주요-기술-의사결정-기록-adr)에서 관리하며 이 문서에 복제하지 않습니다.

## Decision Index

| ID | 상태 | 제목 | 영향 영역 |
| :--- | :--- | :--- | :--- |
| ADR-001 | Accepted | 사용자 브랜딩 `ALP` vs 내부 식별자 `auto-lyrics-player` 분리 | AppData 호환, 패키징 |
| ADR-002 | Accepted | Local-First 기본 파이프라인 및 외부 전송 옵트인(Gemini API) | Privacy, AI Pipeline |
| ADR-003 | Accepted | `ffprobe.exe` 배제 및 `ffmpeg -f ffmetadata` 기반 파싱 | Binary, Media |
| ADR-004 | Accepted | Vanilla JS 무번들러 Renderer + `lyrics-core.js` UMD 공용 모듈 | Renderer, Shared |
| ADR-005 | Accepted | Node 내장 `node --test` 및 무의존 정적 검사 채택 | Test, Tooling |
| ADR-006 | Accepted | Python 사이드카 PyInstaller(`--onefile`) + CUDA 온디맨드 다운로드 및 CPU 폴백 | Build, Sidecar |

---

## ADR-001: 사용자 브랜딩 `ALP` vs 내부 식별자 `auto-lyrics-player` 분리
- **상태**: Accepted
- **배경**: 사용자 표시 이름을 `ALP`로 정리하면서도 기존 사용자의 캐시·설정·Whisper 모델·CUDA 팩(`AppData\Roaming\auto-lyrics-player`) 경로가 끊기지 않아야 합니다.
- **결정**: 사용자 표시 이름은 `ALP`(`ALP — Auto Lyrics Player`)를 사용하고, `package.json`의 `"name": "auto-lyrics-player"`는 변경하지 않습니다.
- **결과/트레이드오프**: 표시 이름과 패키지 식별자를 의도적으로 구분해 관리해야 하지만 기존 사용자 데이터 호환성이 유지됩니다.

## ADR-002: Local-First 기본 파이프라인 및 외부 전송 옵트인(Gemini API)
- **상태**: Accepted
- **배경**: 오디오·가사 데이터 프라이버시와 오프라인·무료(API 키 불필요) 사용성을 기본 경험으로 보장해야 합니다.
- **결정**: 기본 엔진은 오프라인 로컬 Whisper + `forced_aligner.py`(DTW 강제 정렬)로 고정하고, Gemini API 호출은 사용자가 해당 엔진을 선택하거나 보조 `AI 가사 보정`을 명시 실행한 경우에만 허용합니다.
- **결과/트레이드오프**: 로컬 모델·CUDA 팩 관리 비용이 따르지만 기본 동작의 프라이버시와 오프라인 신뢰성을 확보합니다.

## ADR-003: `ffprobe.exe` 배제 및 `ffmpeg -f ffmetadata` 기반 파싱
- **상태**: Accepted
- **배경**: 설치 파일 및 배포 바이너리 용량을 경량화해야 합니다.
- **결정**: `ffprobe.exe`를 번들링하거나 호출하지 않으며, 메타데이터·내장 가사 파싱은 `ffmpeg -f ffmetadata` 기반으로 처리합니다.
- **결과/트레이드오프**: 일부 메타데이터 추출 구현을 직접 유지해야 하나 중복 미디어 바이너리 배포를 피합니다.

## ADR-004: Vanilla JS 무번들러 Renderer + `lyrics-core.js` UMD 공용 모듈
- **상태**: Accepted
- **배경**: 데스크톱 앱에서 빌드 복잡도를 낮추고, Renderer와 Node 테스트가 동일한 순수 비즈니스 로직을 공유해야 합니다.
- **결정**: `contextIsolation: true`·`nodeIntegration: false` 보안 경계 아래 번들러 없이 `<script>` 순서로 모듈을 로드하며, 순수 로직·출처 상수·상태 기술자는 `src/shared/lyrics-core.js`(UMD)로 일원화합니다.
- **대안 검토**: React/TypeScript/Vite 번들러 전환 — 사전 승인 없이 도입하지 않으며 현 구조의 유지보수성과 테스트 가능성을 우선합니다.
- **결과/트레이드오프**: `<script>` 로딩 순서와 전역 참조(`scripts/check-renderer-globals.js`) 관리가 필요하지만 빌드 오버헤드와 의존성 부담이 매우 낮습니다.

## ADR-005: Node 내장 `node --test` 및 무의존 정적 검사 채택
- **상태**: Accepted
- **배경**: 외부 테스트·린트 패키지 의존성과 설정 복잡도를 최소화해 빠른 검증 루프를 유지해야 합니다.
- **결정**: 테스트는 Node 내장 러너(`node --test`)만 사용하고, 구문·전역 검사는 `scripts/check-syntax.js`와 `scripts/check-renderer-globals.js` 무의존 스크립트로 수행합니다.
- **결과/트레이드오프**: 서드파티 생태계 유틸(모킹·어설션 DSL 등) 없이 최소 스텁 패턴으로 테스트를 작성하지만 CI와 로컬 검증 속도가 빠릅니다.

## ADR-006: Python 사이드카 PyInstaller(`--onefile`) + CUDA 온디맨드 다운로드 및 CPU 폴백
- **상태**: Accepted
- **배경**: 일반 사용자의 Python 미설치 환경에서도 동작해야 하며, GPU 환경은 가속하되 설치 파일 용량 폭발은 피해야 합니다.
- **결정**: `scripts/setup-binaries.js`로 Python 사이드카를 PyInstaller `--onefile`(`bin/win32/transcribe.exe` 등)로 번들링하고, 대용량 CUDA 팩은 앱 내 온디맨드 다운로드로 분리하며 미설치·실패 시 CPU(`int8`)로 자동 폴백합니다.
- **결과/트레이드오프**: Python 서비스 변경 시 `setup-binaries.js` 수집 범위·`asarUnpack` 확인과 로컬 `npm run build` 검증이 필요합니다.

---

## 새 결정 추가 템플릿
```markdown
## ADR-XXX: [결정 제목]
- **상태**: Proposed | Accepted | Deprecated | Superseded by ADR-YYY
- **배경**: 해결하려는 문제와 제약 조건
- **결정**: 채택한 설계/기술 선택
- **대안 검토**: 고려했으나 선택하지 않은 대안과 탈락 이유
- **결과/트레이드오프**: 이 결정으로 얻는 이점과 감수해야 할 비용/위험
```
