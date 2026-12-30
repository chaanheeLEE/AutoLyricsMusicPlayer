# ALP — Auto Lyrics Player

<p align="right"><strong>한국어</strong> | <a href="README.en.md">English</a></p>

<p align="center">
  <img src="src/assets/app.png" alt="Auto Lyrics Player App Screenshot" width="94%" />
</p>

**ALP (Auto Lyrics Player)**는 내 PC에 저장된 음원을 감상하면서 AI로 실시간 동기화 가사를 자동 생성하고 맞춰 주는 **싱크 가사 뮤직 플레이어**입니다.

> **[최신 Windows 설치 파일 다운로드 (GitHub Releases)](https://github.com/chaanheeLEE/AutoLyricsMusicPlayer/releases)** (`v1.2.0` 이상 · 별도 Python/FFmpeg 설치 불필요)
>
> `Windows 10/11 (64-bit)` · `MP3 / FLAC / WAV / M4A / OGG` · `기본 오프라인 로컬 처리 (음원 외부 미전송)`
>
> *안내: 설치 파일에 코드 서명이 아직 적용되지 않아 Windows SmartScreen 경고가 표시될 수 있습니다. **`추가 정보` → `실행`** 으로 진행할 수 있으며, 릴리즈에 첨부된 `SHA256SUMS.txt`로 무결성을 검증할 수 있습니다.*

---

## 3단계 빠른 시작

1. **[GitHub Releases](https://github.com/chaanheeLEE/AutoLyricsMusicPlayer/releases)** 에서 최신 `AutoLyricsPlayer Setup <version>.exe`를 내려받아 설치합니다. (첫 실행 안내에서 **`추천 모델 설치 후 시작`** 으로 기본 `Whisper Small`을 바로 설치하거나, **`설치 없이 시작`** 으로 즉시 플레이어를 열 수 있습니다.)
2. 앱을 실행하고 **`+ 음악 추가`** 로 MP3, FLAC, WAV, M4A 등 음원 파일을 엽니다.
3. 가사가 없는 곡이라면 **`가사 자동 생성`** (또는 가사가 이미 있다면 **`가사 싱크 맞추기`**)을 누르세요. (`설정 > AI 및 음성 분석`에서 **곡 전환 시 자동 생성**을 켜 두면 재생만 해도 자동으로 가사 싱크를 맞춰 줍니다.)

---

## 주요 기능

### 1. 공식·보유 가사 우선 로컬 싱크 맞추기
- **로컬·내장 가사 자동 로드**: 같은 폴더의 `.lrc` 파일 → 음원 파일 안에 내장된 태그 가사 → 같은 폴더의 `<파일명>.txt` 가사 텍스트 순서로 우선 불러옵니다.
- **API 키 없이 로컬 초정밀 싱크 (`가사 싱크 맞추기`)**: 내장 가사·`.txt` 파일·직접 입력한 가사 텍스트가 있거나 온라인 공식 가사(LRCLIB)를 찾은 경우, 별도 클라우드 API 키 없이 내 PC에서 음원에 맞춰 정확한 타임스탬프를 생성합니다.
- **가사 텍스트 직접 입력·수정**: 온라인에서 가사를 찾지 못했거나 기존 가사에 오타·누락이 있을 때는 **`가사 입력`** 모달에서 원본 태그 수정 없이 바로 붙여넣고 싱크를 다시 맞출 수 있습니다.

### 2. 오프라인 & 클라우드 하이브리드 AI 전사
- **가사 없는 곡 AI 전사**: 공식 가사가 없는 곡이나 라이브·인디 음원도 로컬 AI 엔진(`Whisper`)이 직접 음성을 인식(AI 전사)해 타임스탬프를 생성합니다.
- **보컬 분리로 인식률 보완**: 반주가 크거나 묵직한 곡에서는 **보컬 분리** 옵션을 켜 반주 노이즈를 줄인 뒤 AI 전사를 실행할 수 있습니다. (로컬 가사 싱크 맞추기 시에는 속도 유지를 위해 자동 우회됩니다.)
- **자동 생성 & 다음 곡 미리 준비**: 수동 / 자동 생성 / 자동 생성+AI 가사 보정을 선택할 수 있고, 재생 목록 및 셔플 순서에 맞춰 다음 곡 가사도 백그라운드에서 미리 준비합니다.

### 3. 투명 플로팅 가사창 & 나만의 화면 꾸미기
- **항상 위 투명 플로팅 가사창**: 웹서핑이나 게임 중에도 바탕화면에 가사만 띄워 볼 수 있으며, **마우스 관통 잠금**, 글자 크기, 투명도, 배경/글자 색상, 정렬 방향, **컨트롤 버튼 위치 6종**을 **설정 변경 시 실시간 미리보기**로 자유롭게 조절할 수 있습니다.
- **듀얼 다크 테마**: `Lyra Lavender`(기본)와 `Emerald Dark` 테마를 클릭 한 번으로 전환합니다.
- **메인·플로팅 독립 글씨체**: 메인 감상 화면과 플로팅 가사창에 각각 다른 글꼴(고딕 · 명조 · 라운드 · 고정폭 4종 프리셋 또는 내 PC 시스템 폰트 직접 입력)을 적용할 수 있습니다.

### 4. 가사 편집기 & 실사용 안정성
- **직관적인 줄 단위·일괄 가사 편집**: 우측 상단 **`가사 편집`** 버튼으로 편집 화면을 열어 다중 선택(`Shift`/`Ctrl`) 일괄 싱크 이동(`±0.1s`, `±0.5s`)·삭제, 줄 추가(`+`)·분할·병합, 실행 취소(`Ctrl+Z`/`Ctrl+Y`)와 왼손 한 손 편집 단축키(`WASD + QER`, 설정에서 변경·충돌 자동 해제 지원)로 빠르게 수정할 수 있습니다. 라이브러리는 가사 상태를 **`Y`**(완료) / **`?`**(일부 확인 필요) / **`!`**(전반 확인 필요) / **`N`**(미완료) 4단계로 표시하며, `?` 곡은 1줄 경량 배너의 **`오류 줄 편집`** 버튼으로 첫 확인 필요 줄에 바로 이동할 수 있습니다. 편집기 줄 목록의 기호 배지(`!`/`?`/`✓`)와 상단 아이콘 바(`[✓]` 확인 후 다음 오류 줄 자동 이동, `[↓]` 다음 오류 줄)로 모든 오류 줄을 해결해 저장한 경우에만 라이브러리 상태가 **`Y`**로 전환됩니다(기존 싱크 가사의 모든 줄을 삭제하고 저장하면 저장된 가사 캐시를 삭제합니다). (편집 중에는 곡 종료 시 다음 곡으로 자동 전환되지 않으며, 수동 전환 시 편집 내용을 자동 저장합니다.)
- **원본 파일명 기준 내보내기 & 태그 내장 (Embed)**: 완성된 가사를 원본 오디오 파일명 기준의 `.lrc` 또는 `.vtt` 자막 파일로 저장하거나, MP3·FLAC·M4A 음원 파일 내부에 직접 기록해 다른 기기/플레이어에서도 그대로 쓸 수 있습니다.
- **원본 파일 유실 대응 & 상태 유지**: 음원 파일이 이동·변경된 경우 **`파일 다시 찾기`** 로 기존 가사 캐시를 보존한 채 경로만 재연결할 수 있으며, 볼륨 설정도 재실행 후 그대로 유지됩니다.

---

## 싱크 정확도 및 성능

내장 로컬 싱크 엔진(`Whisper Small` 기반)은 클라우드 API 없이도 기존 `AI 전사 + AI 가사 보정` 대비 **평균 오차를 약 4.5배 줄이고 처리 속도를 약 2.1배 단축**했습니다.

| 방식 | 평균 오차 (중앙값) | ±0.5초 이내 | ±1.0초 이내 | 6트랙 총 소요 시간 | 외부 API |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **로컬 가사 싱크 맞추기 (`Small` · 권장)** | **`0.27초` (`0.15초`)** | **`82.8%`** | **`96.8%`** | **`60.8초` (곡당 ~10초)** | **없음 (오프라인)** |
| 로컬 가사 싱크 맞추기 (`Base` · 경량) | `0.54초` (`0.20초`) | `77.1%` | `93.7%` | `62.4초` | 없음 (오프라인) |
| 이전 방식 (`Small` AI 전사 + AI 가사 보정) | `1.24초` (`0.30초`) | `64.3%` | `75.4%` | `128.8초` | Gemini API 필요 |

> 한국어·영어·일본어 6트랙(141줄 · 발라드/록/긴 간주/반복 후렴 포함), 로컬 NVIDIA CUDA GPU 기준 측정 결과입니다. CPU 환경에서는 처리 시간이 더 길어질 수 있습니다. 또한 `v1.2.3`의 1~2줄 Lookahead Soft-Skip 적용으로 실사용 실패 7곡(`out/toCheck`) 기준 `Start MAE 6.018s → 0.615s`, `±1.0s 44.1% → 89.8%`, `AppWarn 7/7 → 1/7`로 복구했습니다. 상세 실험 기록 및 기술 결정은 [docs/sync-benchmark.md](docs/sync-benchmark.md)를 참고하세요.

---

## 더 빠르고 정확하게 쓰는 팁 (선택 설정)

- **클라우드 AI 전사 & 가사 보정 (`Gemini API Key`)**: `설정 > AI 및 음성 분석`에 Google AI Studio에서 발급받은 Gemini API 키를 입력하면, 클라우드 AI 전사 및 보조 **`AI 가사 보정`** 기능을 사용할 수 있습니다.
- **NVIDIA GPU 가속 (`CUDA`)**: NVIDIA 그래픽카드가 있다면 같은 설정 탭에서 **CUDA 가속 팩**을 원클릭으로 설치해 로컬 가사 싱크·AI 전사 속도를 크게 높일 수 있습니다.
- **가벼운 기본 설치**: 대용량 AI 모델과 CUDA 팩은 설치 파일에 억지로 포함하지 않고, 필요할 때만 앱 안에서 다운로드·취소·삭제할 수 있도록 구성했습니다.

---

## 개발자 가이드 & 기술 스택

<details>
<summary>로컬 개발 실행, 테스트, 빌드 명령어 및 아키텍처 요약 펼치기</summary>

### 소스 코드 실행 및 검증
```bash
# 1. 저장소 클론 및 패키지 설치
git clone https://github.com/chaanheeLEE/AutoLyricsMusicPlayer.git
cd AutoLyricsMusicPlayer
npm install

# 2. 앱 실행 / 개발자 도구 포함 실행
npm start
npm run dev

# 3. 정적 구문·렌더러 전역(no-undef) 검사 및 단위·통합 테스트
npm run check
npm test

# 4. 동기화 정확도 정량 벤치마크 & docs/todo.md 동기화 감사
npm run eval:sync
npm run todo:check
npm run todo:sync

# 5. 프로덕션 빌드 (Node.js 22.12+, Python 3.11 + requirements.txt 환경 필요 · Windows NSIS 설치 파일 생성)
npm run build
```

### 기술 스택 및 핵심 구조
- **Desktop / UI**: Electron, Vanilla JS / HTML / CSS (`contextIsolation: true`, `src/shared/lyrics-core.js` UMD 공유 유틸, 도메인별 Main IPC 모듈 `src/main/ipc/`)
- **Local Sync, STT & Vocal Separation**: Python `faster-whisper` (`transcribe.py` + `forced_aligner.py` DTW 로컬 싱크 및 긴 간주 역방향 보정 / PyInstaller `--onefile`) + `UVR-MDX-NET-Voc_FT` ONNX (`onnxruntime-directml` GPU/CPU 가속 및 자동 폴백)
- **Cloud Alignment & Post-processing**: Google Gemini (`gemini-3.5-flash-lite` 기본 + `gemini-3.1-flash-lite` / `gemini-3.8-flash` 503·429 자동 폴백), LIS 기반 시간 역행·점프 이상치 제거 및 보간 (`src/main/helpers/lyrics-aligner.js`)
- **Automated Verification**: Node.js 내장 테스트 러너(`node --test`) 기반 비동기 작업 격리·IPC 계약·정합 파이프라인·렌더러 부팅 스모크 테스트, 무의존 `no-undef` 정적 검사(`scripts/check-renderer-globals.js`), 동기화 벤치마크([docs/sync-benchmark.md](docs/sync-benchmark.md))

</details>

---

## 문서 및 변경 이력
- 버전별 변경 이력: [CHANGELOG.md](CHANGELOG.md)
- 향후 개발 및 개선 로드맵: [docs/todo.md](docs/todo.md)
- 아키텍처 개요: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- 주요 기술 결정(ADR): [docs/DECISIONS.md](docs/DECISIONS.md)
- 개인정보 처리방침 및 오픈소스 고지: [docs/PRIVACY.md](docs/PRIVACY.md)

---

## 라이선스 및 개인정보 보호
- **라이선스**: 이 프로젝트는 **GNU General Public License v3.0 (`GPL-3.0`)**에 따라 배포됩니다. 전문은 [LICENSE](LICENSE)를 참고하세요.
- **주요 오픈소스 구성 요소**: Electron(MIT), `faster-whisper`(MIT), `FFmpeg`([GyanD/codexffmpeg](https://github.com/GyanD/codexffmpeg), GPL-3.0), ONNX Runtime(MIT), `@google/genai`(Apache-2.0)
- **개인정보 보호**: 텔레메트리나 사용 통계를 수집하지 않으며 기본 동작은 오프라인 로컬 처리입니다. 외부 통신은 사용자가 설정에서 허용한 온라인 가사 조회(LRCLIB), 직접 입력한 Gemini API 키 기반 기능, 모델·CUDA 팩 수동 다운로드 시에만 발생합니다. 자세한 내용은 [docs/PRIVACY.md](docs/PRIVACY.md)를 참고하세요.
