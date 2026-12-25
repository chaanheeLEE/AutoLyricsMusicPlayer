# Updated — Auto Lyrics Player (ALP)

다음 릴리즈에 반영될 완료 업데이트 내역을 작성합니다. (이전 버전 이력은 [CHANGELOG.md](../CHANGELOG.md) 참고)

---

<!-- 다음 릴리즈 내역을 여기에 최신순으로 작성하세요 -->

## v1.2.3 (초안) — 강제 정렬 Soft-Skip 고도화 및 확장 벤치마크

### 개선
- **강제 정렬(`forced_aligner.py`) 1~2줄 Lookahead Soft-Skip 및 내부 갭 양방향 보간 적용**:
  - 짧은 감탄사·한/영 혼용·잘린 구절 등 저신뢰 줄 하나가 커서를 영구 정지시켜 후반부 전체가 `unaligned_tail`로 붕괴하던 문제를 해결했습니다(강한 후속 앵커 확인 시 `recenter` 기회 후 보류 전진, 보류된 줄은 인접 정렬 구간 사이에서 양방향 보간).
  - 실사용 실패 7곡(`out/toCheck`) 기준 `Start MAE 6.018s → 0.615s`, `±1.0s 44.1% → 89.8%`, 앱 저신뢰 경고 `7/7 → 1/7`(청취 가능 6/6곡 완전 복구)로 크게 개선되었으며, 기존 6트랙 골든 셋 무회귀(`Start MAE 0.274s`, `±0.5s 82.3% → 82.8%`)를 확인했습니다.

### 도구·진단
- **정량 벤치마크(`scripts/eval-sync.js`) 지표 확장 및 진단 트레이스(`--debug_trace`) 추가**:
  - `Median`, `>2s`/`>5s` 대형 이탈 줄 수, `firstDriftLine`, 앱 저신뢰 경고 판정(`appQuality`, `AppWarn`), 추후 STT 비교용 `CER`·비보컬 구간 환각 줄 수, Windows Peak RAM 계측(64비트 `ctypes` 핸들 시그니처 보정 포함), `--dump-pred` 예측 원문/줄별 오차 덤프, `LRCs/` 하위 폴더 폴백을 추가했습니다(기존 리포트 JSON 하위 호환 유지).
  - `forced_aligner.py` / `transcribe.py` / `transcription-worker.js`에 옵트인 `--debug_trace` 진단 트레이스 JSON 출력 기능을 연결했습니다.
