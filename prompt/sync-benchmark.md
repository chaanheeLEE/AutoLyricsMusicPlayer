# ALP 동기화 정확도 벤치마크 실험 템플릿 (`sync-benchmark`)

`scripts/eval-sync.js`와 6트랙 골든 셋(`out/benchmark-kit`)을 사용해 정렬 알고리즘·후처리·Whisper 모델(`base` / `small` / `large-v3-turbo`) 변경을 감이 아닌 수치로 검증할 때 사용합니다.

---

## 현재 대표 기준선 (`benchmark/` 로컬 · [docs/sync-benchmark.md](../docs/sync-benchmark.md) 공식 리포트)
- Gemini 2단계 기준선: `benchmark/a3-chorus-fix-pipeline-small-align.json` (`Start MAE 1.238s`, `P90 4.233s`, `±1.0s 75.4%`)
- 강제 정렬 v2 최신 기준선: `benchmark/a4-forced-align-small-v2.json` (`Start MAE 0.274s`, `P90 0.618s`, `Max 2.560s`, `±0.5s 82.3%`, `±1.0s 96.8%`, `60,634ms`)

---

## 복붙용 프롬프트

```text
목표 실험: [예: Whisper base vs small 강제 정렬 정확도·속도 비교 / 후처리 임계값 튜닝]
기준 파일: benchmark/a4-forced-align-small-v2.json

아래 절차대로 정량 실험을 진행해줘.

1. 실험 가설 및 변경 범위 (실행 전 3줄 요약)
   - 무엇을 왜 바꾸는지, 예상되는 trade-off(정확도 vs 속도 vs 메모리)를 짧게 정리해.
2. 테스트 & 벤치마크 실행
   - 코드 변경이 있었다면 먼저 py_compile / npm run check / npm test 통과 확인
   - node scripts/eval-sync.js run --dir out/benchmark-kit --model <모델> [--forced-align] --out benchmark/<실험명>.json 실행
   - node scripts/eval-sync.js compare --base benchmark/a4-forced-align-small-v2.json --curr benchmark/<실험명>.json 실행
3. 결과 보고 (사실만 수치로)
   - 전체 지표 비교표: Start MAE, Median, P90, Max, ±0.3s, ±0.5s, ±1.0s, 총 Latency
   - 트랙별 비교표 (01~06 전 트랙)
   - 어느 한 트랙이라도 Start MAE가 0.15s 이상 악화되거나 P90이 크게 튀면 worstLines 원인을 분석
   - 최종 판정: [채택 / 조건부 보완 / 롤백] 및 근거
4. 마일스톤 문서 누적 (유의미한 결론이 난 경우)
   - 채택/기각 의사결정이 확정된 마일스톤 실험이면 docs/sync-benchmark.md 의 요약표(1행)와 ADR에 누적할 초안을 제안해줘.
```

> 주의: `--use-align` 옵션은 유료 Gemini API를 호출하므로 꼭 필요할 때만 명시적으로 지시할 것.
