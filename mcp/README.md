# Policy Preview Lite · 로컬 MCP 서버

이 서버는 질문을 생성하거나 인터뷰를 진행하지 않습니다. 배포본의 [SKILL.md](../plugin/skills/policy-preview-lite/SKILL.md) 한 파일만 돌려줍니다. 공개·가상 정책 문구는 서버가 아니라 사용자가 선택한 호스트에서 다룹니다. 서버에는 문서 업로드, 도구 호출, 네트워크 연결, 키 설정, 요청 기록, 파일 쓰기가 없습니다. 호스트 자체의 데이터 처리는 별개입니다.

## 실행 및 검증

Node.js 22 이상을 권장합니다. `npm install`은 필요 없습니다. 압축을 풀어 `mcp/`와 `plugin/`을 나란히 둔 뒤 배포본 최상위 폴더에서 실행합니다. Windows PowerShell, macOS 터미널에서 명령은 같습니다.

```sh
node --test mcp/smoke.test.mjs
node mcp/server.mjs
```

두 번째 명령은 웹 페이지를 열지 않습니다. 정상 실행 시 표준 입력에서 한 줄짜리 JSON-RPC 메시지를 기다리며 표준 출력에는 응답만 씁니다. 터미널에서 직접 실행했다면 `Ctrl+C`로 종료합니다. MCP 호스트의 **로컬 stdio 서버** 등록 화면에서는 명령을 `node`, 인수를 추출한 `mcp/server.mjs`의 **절대 경로 한 개**로 설정하세요. 호스트에서 `node`를 못 찾으면 Node 실행 파일도 절대 경로로 지정합니다. URL이나 인증 토큰은 없습니다.

## 호스트가 읽는 방식

- **Skills over MCP 베타:** `2026-07-28`의 `server/discover`가 `resources`와 `extensions["io.modelcontextprotocol/skills"]`를 알립니다. `skills/list`로 항목을 찾거나 `skills/get`에 URI를 전달해 직접 조회합니다. `resources/read`로 `skill://policy-preview-lite/SKILL.md`를 읽습니다. 각 요청에는 프로토콜 버전과 클라이언트 기능을 `params._meta`에 포함하며, 클라이언트 정보도 보낼 수 있습니다. `directoryRead`는 제공하지 않습니다.
- **일반 리소스 호환 경로:** `2025-11-25` 또는 `2025-06-18` 클라이언트는 `initialize` → `notifications/initialized` → `resources/list` → `resources/read`를 사용합니다. 이 경로에서는 스킬 확장을 광고하지 않습니다.
- **읽기와 실행은 다릅니다.** 리소스를 읽어도 스킬이 자동 활성화되지 않습니다. 활성화와 승인 관리는 호스트의 책임입니다. 베타 호스트는 반환된 파일의 바이트 수와 `sha256:` 다이제스트 및 프런트매터를 항목과 대조해야 합니다. 다이제스트는 발행자 인증 서명이 아닙니다.

테스트는 실제 Node 하위 프로세스를 실행해 양방향 stdio로 통신합니다. 베타·일반 리소스 경로, 원본 한국어 UTF-8 바이트와 해시 일치, 잘못된 요청·버전·URI·미지원 작업 거부, 깨끗한 EOF 종료를 확인합니다. 테스트가 통과해도 특정 데스크톱 앱의 베타 지원이나 마켓 등록을 뜻하지 않습니다.

**유지보수 범위:** 번들 스킬은 단일 일반 파일이며 YAML 프런트매터는 한 줄에 한 필드, JSON 큰따옴표 문자열 형태입니다. 파일을 추가하거나 이 형식을 바꾸면 미완성 매니페스트를 게시하지 않고 시작을 중단합니다. 현재 릴리스 전용 로더이며 범용 YAML 파서가 아닙니다.

규격: [Skills 확장 베타](https://github.com/modelcontextprotocol/ext-skills/blob/main/specification/beta/skills.mdx) · [발견 응답](https://modelcontextprotocol.io/specification/2026-07-28/server/discover) · [버전 호환](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning)
