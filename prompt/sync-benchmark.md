# ALP 동기화 정확도 벤치마크 실험 템플릿 (`sync-benchmark`)

`scripts/eval-sync.js`와 6트랙 골든 셋(`out/benchmark-kit`)을 사용해 정렬 알고리즘·후처리·Whisper 모델(`base` / `small` / `large-v3-turbo`) 변경을 감이 아닌 수치로 검증할 때 사용합니다.

---

## 현재 대표 기준선 (`benchmark/` 로컬 · 수치는 [docs/sync-benchmark.md](../docs/sync-benchmark.md) 요약표가 단일 출처)
- Gemini 2단계 기준선: `benchmark/a3-chorus-fix-pipeline-small-align.json`
- 강제 정렬 최신 기준선(`현행 기준선` 행): `benchmark/golden-softskip2-only-small.json`
- 기준선이 바뀌면 `docs/sync-benchmark.md` 표를 갱신하고, 이 파일의 파일명만 맞춥니다(수치는 여기에 복제하지 않습니다).

---

## 복붙용 프롬프트

```text
목표 실험: [예: Whisper base vs small 강제 정렬 정확도·속도 비교 / 후처리 임계값 튜닝]
기준 파일: benchmark/golden-softskip2-only-small.json

아래 절차대로 정량 실험을 진행해줘.

1. 실험 가설 및 변경 범위 (실행 전 3줄 요약)
   - 무엇을 왜 바꾸는지, 예상되는 trade-off(정확도 vs 속도 vs 메모리)를 짧게 정리해.
2. 테스트 & 벤치마크 실행
   - 코드 변경이 있었다면 먼저 py_compile / npm run check / npm test 통과 확인
   - node scripts/eval-sync.js run --dir out/benchmark-kit --model <모델> [--forced-align] --out benchmark/<실험명>.json 실행
   - node scripts/eval-sync.js compare --base benchmark/golden-softskip2-only-small.json --curr benchmark/<실험명>.json 실행
3. 결과 보고 (사실만 수치로)
   - 전체 지표 비교표: Start MAE, Median, P90, Max, ±0.3s, ±0.5s, ±1.0s, 총 Latency (확장 지표 도입 시 대형 이탈 줄 수, 앱 저신뢰 경고, RAM/VRAM, STT 모드 CER·비보컬 환각 줄 수 포함)
   - 트랙별 비교표 (골든 셋 01~06 전 트랙; 실사용 실패 곡셋 병행 시 실패 셋 결과도 별도 표로 구분)
   - 어느 한 트랙이라도 Start MAE가 0.15s 이상 악화되거나 P90이 크게 튀면 worstLines 원인을 분석 (`--debug_trace` / 예측 원문 덤프 활용)
   - 최종 판정: [채택 / 조건부 보완 / 롤백] 및 근거
4. 마일스톤 문서 누적 (유의미한 결론이 난 경우)
   - 채택/기각 의사결정이 확정된 마일스톤 실험이면 docs/sync-benchmark.md 의 요약표(1행)와 ADR에 누적할 초안을 제안해줘.
```

> 주의: `--use-align` 옵션은 유료 Gemini API를 호출하므로 꼭 필요할 때만 명시적으로 지시할 것.

> **로컬 전용 파일**: `benchmark/`와 `out/benchmark-kit`(골든 6트랙), 실사용 실패 곡셋(예: `out/toCheck`)은 `.gitignore` 대상이라 저장소에 없습니다. 클론 직후에는 존재하지 않으므로, 없으면 실험 전에 사용자에게 곡셋 위치를 확인하고 임의로 대체 데이터를 만들지 마십시오. 알고리즘 변경 시에는 **골든 셋 무회귀 + 실패 곡셋 개선**을 함께 검증합니다. 기준선 수치의 공식 기록은 [docs/sync-benchmark.md](../docs/sync-benchmark.md) 요약표입니다.
