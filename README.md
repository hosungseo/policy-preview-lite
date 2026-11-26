# 백번 미리 묻다 · Policy Preview Lite

공개 또는 가상 정책 한 줄을 입력하면, 서로 다른 현장 당사자에게 물을 중립적인 질문 세 개를 제안합니다. 실제 여론을 추정하지 않습니다.

- [Claude 심사용 스킬](plugin/README.md): 지침만 포함합니다. 서버나 API 키는 필요 없습니다.
- [스킬 원본](plugin/skills/policy-preview-lite/SKILL.md): Claude의 플러그인 추가 화면에서 이 마크다운 파일을 업로드할 수도 있습니다.

실제 문서나 개인정보 대신 공개·가상 문구를 사용하세요.

## 선택: Claude Code에서 Skills over MCP 사용

[MCP 실행 및 테스트 안내](mcp/README.md). 로컬 서버가 동일한 스킬 지침을 제공하며 사용자의 정책 문구는 서버로 전달할 필요가 없습니다. 호환되는 Claude Code 터미널에서 저장소를 내려받은 후 `claude mcp add --transport stdio policy-preview-lite -- node /absolute/path/to/mcp/server.mjs`로 연결하세요. 이 로컬 프로그램은 Claude 웹용 원격 커넥터 URL이 아닙니다. 디렉터리 심사 대상은 `plugin/` 단독입니다.

## 실험판: 합성 관점 카드판

질문 대상을 고를 때 참고할 합성 카드 24장을 담은 [카드판](experimental/policy-preview-cards/README.md)도 있습니다. 디렉터리 심사 대상은 아니며, Claude에 SKILL.md를 직접 올려 씁니다.
