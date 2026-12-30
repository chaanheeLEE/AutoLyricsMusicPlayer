---
name: security-audit
description: Electron 보안 경계·preload 노출·IPC 입력 검증·XSS·프라이버시 외부 전송·API 키·다운로드 무결성을 감사할 때 사용. "보안 점검", "프라이버시 감사", "preload 검증", "XSS 점검" 요청에 적용.
---

# security-audit

> **권장 모드**: `High` | **전제**: 루트 [AGENTS.md](../../../AGENTS.md) 섹션 2-1 및 [docs/PRIVACY.md](../../../docs/PRIVACY.md)

## 목표 & 범위 (Goal / Scope)
- Electron 보안·프라이버시 원칙을 기준으로 지정 범위(기본: 현재 `git diff`)를 점검하고 한국어로 보고합니다.

## 제약 (Constraints)
- **2단계 게이트**: 코드는 점검 보고 후 사용자 승인을 받아 수정합니다.
- 확인하지 못한 항목은 통과로 간주하지 말고 `미확인`으로 명시합니다.
- Gemini API 키나 실제 사용자 경로/데이터를 보고서·로그에 그대로 노출하지 않습니다.

## 점검 항목 (8대 체크리스트)
1. **Electron 설정**: `contextIsolation`, `nodeIntegration`, `sandbox`, `webSecurity`, 새 창·네비게이션 제한(`will-navigate`, `setWindowOpenHandler`), 로컬 전용 CSP(`default-src 'self'` 등).
2. **preload 노출 범위**: `ipcRenderer` 원본 노출 여부, 불필요하게 넓은 API, 채널 정합성(`test/ipc-router.test.js`).
3. **IPC 입력 검증**: 경로·ID·옵션 인자의 타입·허용 범위 검증, path traversal, 드라이브 루트(`C:\`)에서 `path.sep` 중복 없는 `path.relative` 경계 검사, 임의 파일 읽기/쓰기.
4. **프로세스 실행**: `child_process` 인자 배열 사용 여부, 셸 문자열 결합, 파일명 인젝션, `ffprobe` 미사용.
5. **XSS**: `innerHTML` 사용처의 `window.lyricsCore.escapeHtml` 적용, 가사·메타데이터·스크래핑 결과 처리(`textContent` 우선).
6. **프라이버시**: 사용자 선택·`AI 가사 보정` 실행 전 외부 전송 여부, 신규 네트워크 호출, 텔레메트리/외부 웹 폰트 CDN.
7. **비밀 정보**: Gemini API 키 저장 위치·로그·에러 메시지 노출, `.env*` 커밋 여부.
8. **다운로드·바이너리**: 모델·CUDA 팩·ffmpeg 다운로드 출처(HTTPS), 무결성 검증(`SHA256SUMS.txt`), 압축 해제 경로/DLL 화이트리스트.

## 출력 형식
- 심각도(`높음` / `중간` / `낮음`) 순 표: `위치(파일:줄) | 문제 | 영향 | 최소 수정안`
- 문제 없음 항목은 한 줄 요약, 확인하지 못한 항목은 별도 명시.
- `preload.js`·외부 전송·API 키 관련 변경은 **사람 검토 권고**를 포함합니다.

## 완료 기준 & 중단/Re-plan 게이트
- **완료 기준**: 8대 점검 항목이 심각도 표·요약·미확인 항목으로 빠짐없이 보고되고, 승인 전 코드 수정이 없음.
- **중단/Re-plan 조건**: 실제 키 노출·임의 파일 쓰기 등 치명적 취약점이 발견되면 수정 전에 즉시 상단 경고로 보고합니다.
