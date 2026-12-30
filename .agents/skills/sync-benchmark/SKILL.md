---
name: sync-benchmark
description: scripts/eval-sync.js와 로컬 골든 셋/실패 곡셋으로 가사 강제 정렬·STT 모델·후처리 변경을 정량 A/B 벤치마크할 때 사용. "벤치마크", "eval-sync", "싱크 정확도 비교", "정렬 A/B 실험", "Whisper 모델 비교" 요청에 적용.
---

# sync-benchmark

> **권장 모드**: `High~XHigh` | **전제**: [docs/sync-benchmark.md](../../../docs/sync-benchmark.md) (수치·기준선의 단일 출처)

## 목표 & 범위 (Goal / Scope)
- `scripts/eval-sync.js`와 6트랙 골든 셋(`out/benchmark-kit`, 필요 시 실사용 실패 곡셋 `out/toCheck`)을 사용해 정렬 알고리즘·후처리·Whisper 모델(`base`/`small`/`large-v3-turbo`) 변경을 수치로 검증합니다.
- **현재 대표 기준선 파일명** (수치는 [docs/sync-benchmark.md](../../../docs/sync-benchmark.md)에만 기록):
  - Gemini 2단계 기준선: `benchmark/a3-chorus-fix-pipeline-small-align.json`
  - 강제 정렬 최신 기준선: `benchmark/golden-softskip2-only-small.json`

## 제약 (Constraints)
- **`--use-align` 옵션은 유료 Gemini API를 호출하므로 사용자의 명시적 지시 없이 실행하지 않습니다.**
- **로컬 전용 파일 보호**: `benchmark/`, `out/benchmark-kit`, `out/toCheck`는 `.gitignore` 대상이라 저장소에 없습니다. 없으면 실험 전에 사용자에게 곡셋 위치를 확인하고 **임의로 대체 데이터를 만들지 않습니다.**
- 알고리즘 변경 시 **골든 셋 무회귀 + 실패 곡셋 개선**을 함께 검증합니다.

## 실행 절차 (4단계)
1. **실험 가설 및 변경 범위 (실행 전 3줄 요약)**
   - 무엇을 왜 바꾸는지, 예상 trade-off(정확도 vs 속도 vs 메모리)를 짧게 정리합니다.
2. **테스트 & 벤치마크 실행**
   - 코드 변경이 있었다면 먼저 `python -m py_compile` / `npm run check` / `npm test` 통과 확인.
   - `node scripts/eval-sync.js run --dir out/benchmark-kit --model <모델> [--forced-align] --out benchmark/<실험명>.json`
   - `node scripts/eval-sync.js compare --base benchmark/golden-softskip2-only-small.json --curr benchmark/<실험명>.json`
3. **결과 보고 (사실만 수치로)**
   - 전체 지표 비교표: `Start MAE`, `Median`, `P90`, `Max`, `±0.3s`, `±0.5s`, `±1.0s`, 총 `Latency` (확장 지표 도입 시 대형 이탈 줄 수, 앱 저신뢰 경고, RAM/VRAM, STT 모드 CER·비보컬 환각 줄 수 포함).
   - 트랙별 비교표 (골든 셋 01~06 전 트랙; 실패 곡셋 병행 시 별도 표).
   - 어느 한 트랙이라도 `Start MAE`가 `0.15s` 이상 악화되거나 `P90`이 크게 튀면 `worstLines` 원인을 분석(`--debug_trace` / 예측 원문 덤프 활용).
   - 최종 판정: `[채택 / 조건부 보완 / 롤백]` 및 근거.
4. **마일스톤 문서 누적 (유의미한 결론 확정 시)**
   - 채택/기각 의사결정이 확정된 마일스톤 실험이면 [docs/sync-benchmark.md](../../../docs/sync-benchmark.md) 요약표(1행)와 ADR에 누적할 초안을 제안합니다.

## 완료 기준 & 중단/Re-plan 게이트
- **완료 기준**: 전체·트랙별 비교표, 악화 트랙 원인 분석, `[채택 / 조건부 보완 / 롤백]` 판정이 실측 수치로 보고됨.
- **중단/Re-plan 조건**: 로컬 곡셋이 없거나 GPU/CUDA 환경 문제로 실행 불가하면 대체 데이터를 만들거나 수치를 추정하지 말고 즉시 중단·보고합니다.
