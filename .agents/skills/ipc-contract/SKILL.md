---
name: ipc-contract
description: Electron Main-Renderer 간 IPC 채널·preload API·진행 이벤트를 추가하거나 변경할 때 6개 접점과 보안·하위 호환성을 일괄 검증하며 구현할 때 사용. "IPC 추가", "preload API", "메인-렌더러 통신", "채널 변경" 요청에 적용.
---

# ipc-contract

> **권장 모드**: `Medium~High` | **전제**: 루트 [AGENTS.md](../../../AGENTS.md) 및 [src/main/AGENTS.md](../../../src/main/AGENTS.md)

## 목표 & 범위 (Goal / Scope)
- IPC 채널·`preload.js` API·진행 이벤트 추가/변경 시 맞물리는 **6개 접점**을 빠짐없이 동기화하고 보안·하위 호환성을 검증합니다.

## 제약 (Constraints)
- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`를 유지하며 `ipcRenderer` 원본을 노출하지 않습니다.
- 호환 파괴 변경(Breaking Change: 채널명/인자/반환/진행 이벤트 필드 삭제·이름 변경)은 사전 승인 없이 수행하지 않습니다.
- `preload.js` 변경은 고위험 변경이므로 완료 보고에 **사람 검토 권고**를 반드시 포함합니다.

## 실행 절차 (4단계)
1. **계약 고정**
   - 채널명(`domain:action`), 요청 인자 타입·옵션 스키마, 반환 형식(`{ ok: true, ... }` / `{ ok: false, error | cancelled }`), 진행 이벤트 필드(`stage`, `percent`, `jobId` 등) 및 `jobId` 없는 기존 이벤트 호환 여부를 먼저 확정합니다.
2. **6개 접점 일괄 동기화**
   1. `src/main/ipc/channels.js` — `IPC_CHANNELS` 등록
   2. 도메인 핸들러(`src/main/ipc/track-ipc.js` / `lyrics-ipc.js` / `transcription-ipc.js` / `models-ipc.js` / `window-settings-ipc.js`)
   3. `src/main/core/ipc-router.js` — 핸들러 연결
   4. `src/main/preload.js` — 문자열 리터럴 채널 + 필요한 최소 API만 `contextBridge.exposeInMainWorld("lyricsPlayer", ...)` 노출
   5. Renderer 호출부(`src/renderer/**`) 및 필요 시 `selectionSeq`/`jobId`/리비전 가드
   6. [docs/ARCHITECTURE.md](../../../docs/ARCHITECTURE.md) 섹션 2 IPC 채널 맵 동기화
3. **보안·경계 점검**
   - 인자 타입·존재 여부·허용 범위 검증, 경로 경계는 `path.sep` 결합 대신 `path.relative`로 드라이브 루트(`C:\`)까지 안전하게 검사.
   - `child_process` 인자 배열 사용, 내부 스택트레이스·API 키 미노출, `catch` 후 로그만 남기고 정상 반환(오류 삼킴) 금지.
   - 보안 영향이 크면 [security-audit](../security-audit/SKILL.md)을 함께 적용합니다.
4. **검증**
   - `test/ipc-router.test.js`에 채널↔preload 정합성 및 실패/경계 케이스 테스트를 추가/갱신합니다.
   - `npm run check`, `npm test` 통과를 확인합니다.

## 출력 형식
- 계약 전후 비교표(`채널 | 요청 인자 | 반환/이벤트 | 호환성`) · 수정된 6개 접점 체크리스트 · 테스트/검증 결과 · 사람 검토 권고(`preload.js` 변경 시).

## 완료 기준 & 중단/Re-plan 게이트
- **완료 기준**: 6개 접점 누락 0건, `test/ipc-router.test.js` 포함 `npm test` 및 `npm run check` 통과.
- **중단/Re-plan 조건**: 기존 소비자 호환 파괴가 필요하거나 보안 경계 완화(Node 권한·임의 경로 접근 등)가 요구되면 구현 전에 승인을 요청합니다.
