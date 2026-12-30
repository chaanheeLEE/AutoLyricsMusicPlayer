# src/main/ 작업 지침

루트 [AGENTS.md](../../AGENTS.md)의 불변 원칙을 전제로, Main 프로세스·워커·Python 서비스 수정 시 추가로 지킬 규칙입니다.

## 1. IPC 채널 추가·변경 절차
1. `ipc/channels.js`의 `IPC_CHANNELS`에 채널 등록 (핸들러는 `IPC_CHANNELS.*` 사용, `preload.js`는 문자열 리터럴이며 `test/ipc-router.test.js`가 둘의 정합성을 검증하므로 함께 갱신)
2. 도메인 핸들러(`track-ipc.js` / `lyrics-ipc.js` / `transcription-ipc.js` / `models-ipc.js` / `window-settings-ipc.js`)에 구현하고 `core/ipc-router.js`에 연결
3. `preload.js`의 `contextBridge.exposeInMainWorld("lyricsPlayer", …)`에 필요한 최소 API만 추가 (`ipcRenderer` 원본 노출 금지)
4. Renderer 호출부 반영 → `test/ipc-router.test.js` 등 테스트 추가
- 핸들러는 인자를 검증(타입·존재 여부·허용 경로)하고, 실패 시 `{ ok:false, error }` 형태로 일관되게 반환합니다.
- 경로 경계 검사는 `path.sep` 문자열 결합 대신 `path.relative`를 사용해 드라이브 루트(`C:\`)에서도 안전하게 하위 경로를 판정합니다.
- **계약 변경·하위 호환성 절차**: IPC 요청·응답·진행 이벤트(`stage`, `percent` 등)·캐시 스키마 변경 시 전후 구조를 비교하고 기존 소비자 및 구버전 캐시(`jobId` 없는 이벤트 포함) 하위 호환성을 먼저 확인합니다. 호환 파괴 변경(Breaking Change)은 사전 승인 없이 수행하지 않습니다.

## 2. 비동기·프로세스 규칙
- 무거운 작업(전사·정렬·보컬 분리·파일 I/O)은 `transcription-worker.js`/자식 프로세스에서 비동기로 실행하고 Main 이벤트 루프를 막지 않습니다.
- 자식 프로세스는 취소·앱 종료 시 반드시 종료하고, 동일 작업의 중복 실행(`jobId`) 및 늦게 도착한 결과 덮어쓰기를 방어합니다.
- 외부 프로세스 종료(`close`) 직후 후속 디스크 캐시 I/O 진입 전에 타임아웃 타이머를 해제하고, `ffmetadata` 가사 태그는 `[CHAPTER]`/`[STREAM]` 앞 전역 메타데이터 영역에 삽입합니다.
- `child_process`는 인자 배열로 호출하고, 사용자 입력·파일명을 셸 문자열에 결합하지 않습니다.
- `ffprobe`는 사용하지 않습니다 (`ffmpeg -f ffmetadata` 사용).

## 3. 프라이버시·외부 API·오류 처리
- Gemini 등 외부 전송 코드(`gemini-service.js`)는 사용자가 엔진을 선택했거나 `AI 가사 보정`을 명시 실행한 경로에서만 호출합니다. 신규 네트워크 호출은 기본 오프라인 동작을 깨지 않는지 확인합니다.
- API 키는 로그·에러 메시지에 출력하지 않습니다.
- **외부 API/AI 폴백 정직성**: Gemini·LRCLIB·Whisper 타임아웃/실패/형식 오류 시 결과를 임의로 지어내지 않고 복구 가능 오류를 반환하거나 기존 데이터를 보존합니다.
- **오류 노출·예외 처리**: 사용자에게 전달되는 오류 메시지에 내부 스택트레이스·원본 예외 덤프를 노출하지 않으며, 의도 없는 빈 `catch {}` 블록을 금지합니다. `catch` 후 로그만 남기고 정상 반환(오류 삼킴)해 호출부가 성공으로 오인하지 않도록 실패 결과를 명확히 반환·전파합니다.

## 4. 캐시·설정
- `cache-manager.js`/`settings-manager.js`를 통해서만 읽고 씁니다. 현재 쓰기는 `fs.writeFile` 직접 호출이므로, 새로 쓰기 경로를 만들거나 크게 고칠 때는 임시 파일 → rename 방식을 우선 검토합니다(기존 동작 변경은 별도 작업으로 분리). 사용자 수동 편집·`syncOffset`·`player_volume`을 덮어쓰지 않습니다.
- 스키마 변경 시 기존 캐시를 읽는 기본값 폴백을 제공합니다. 신규 기본값(단축키 등) 병합 시 구버전 사용자 설정과의 중복 충돌을 처리합니다.

## 5. Python 서비스 (`services/*.py`)
- 수정 후 `python -m py_compile <파일>` 필수, 새 import는 `scripts/setup-binaries.js`의 PyInstaller hidden-import/수집 설정 누락 여부를 확인합니다.
- Node와의 통신(stdout 등) 출력 형식은 호출부 파서와 함께 변경하고, CUDA 불가 시 CPU로 폴백합니다.
- 빌드·바이너리에 영향이 있으면 PR 전 `npm run build`가 필요합니다.
