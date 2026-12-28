<div align="center">

<img src="assets/ui/logo.svg" width="80" height="80" alt="">

# GBrain-Dock

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/dashboard-dark.png">
  <img src="docs/images/dashboard-ko.png" alt="상태 대시보드: 상시 점검, gbrain 서버, Ollama, 임베딩 모델, LLM" width="100%">
</picture>

**AI 코딩 도구들이 하나의 기억을 함께 씁니다.** GBrain-Dock은 [gbrain](https://github.com/garrytan/gbrain)을 한 번에 설치하고, 계속 실행되게 지키고, 내 도구를 연결하고, 세션을 저장합니다(AI 모델을 연결하면 요약도 합니다). 폐쇄망에서도 동작합니다.

지식 서버를 손으로 꾸리지 않고, 내 컴퓨터의 AI 코딩 도구들이 같은 노트와 대화를 기억하게 하고 싶은 사람을 위한 도구입니다.

[English](README.md) | 한국어 | [简体中文](README.zh-CN.md)

**웹사이트와 문서: https://cassiiopeia.github.io/gbrain-dock/**

[![CI](https://github.com/Cassiiopeia/gbrain-dock/actions/workflows/ci.yml/badge.svg)](https://github.com/Cassiiopeia/gbrain-dock/actions/workflows/ci.yml) [![Release](https://img.shields.io/github/v/release/Cassiiopeia/gbrain-dock?sort=semver)](https://github.com/Cassiiopeia/gbrain-dock/releases/latest) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

</div>



## 시작하기

| 하고 싶은 것 | 이렇게 하세요 |
|---|---|
| 내 컴퓨터에서 혼자 쓰기 | 아래대로 설치한 뒤 **이 PC에서 혼자 쓰기** 선택 |
| 팀 저장소 참여 | 설치 뒤 **팀 저장소 참여**를 고르고 관리자가 보낸 초대 파일 열기 |
| 팀원 초대 | 관리하는 팀 brain에서 **Brain → 팀원 초대** |
| 아무것도 바꾸지 않고 둘러보기 | 이 저장소를 clone해 `bun install` 후 `bun src/ui/server.ts --mock` (GBrain-Dock이 이미 실행 중이면 `--port 3199` 추가) |

### Windows 10/11 (x64)

1. [최신 릴리스](https://github.com/Cassiiopeia/gbrain-dock/releases/latest)에서 `gbrain-dock.exe`를 받습니다.
2. 더블클릭합니다. `%LOCALAPPDATA%\gbrain-dock\`에 자신을 복사하고 설정 화면을 엽니다.
3. LLM 제공자를 고르고 **연결 테스트** 후 **저장**합니다.

코드 서명이 없어 SmartScreen이 경고할 수 있습니다. **추가 정보 → 실행**을 누르세요. 같은 릴리스의 `gbrain-dock.exe.sha256`으로 확인할 수 있습니다.

어디서 빌드됐는지 확인: 릴리스 파일에는 GitHub 빌드 증명(attestation)이 붙습니다. [GitHub CLI](https://cli.github.com/)로 `gh attestation verify gbrain-dock.exe --repo Cassiiopeia/gbrain-dock`(dmg, `latest.json`도 같음)를 실행하면 이 저장소의 릴리스 워크플로가 만든 파일인지 확인할 수 있습니다.

### macOS 12 이상 (Apple Silicon, Intel)

1. [최신 릴리스](https://github.com/Cassiiopeia/gbrain-dock/releases/latest)에서 `GBrain-Dock-<버전>-macos-arm64.dmg`(Apple Silicon) 또는 `-macos-x64.dmg`(Intel)를 받습니다.
2. dmg를 열고 **GBrain-Dock**을 **응용 프로그램**으로 끕니다.
3. 실행하면 기본 브라우저에 설정 화면이 열립니다.
4. Ollama가 없으면 자동으로 설치합니다. `/Applications`, Homebrew에 있거나 이미 실행 중인 Ollama는 그대로 씁니다.

#### macOS: 처음 실행 (Gatekeeper)

릴리스 dmg는 Developer ID 인증서로 서명되고 Apple 공증을 받아 처음 실행에 별도 조치가 필요 없습니다. 공증이 도입되기 전에 배포된 릴리스와 포크가 만든 빌드는 ad-hoc 서명만 되어 있어, macOS가 처음 실행을 "확인되지 않은 개발자" 메시지로 막습니다. 이 경우 아래 중 하나를 한 번 하세요.

- Finder에서 **GBrain-Dock 우클릭 → 열기**, 대화상자에서 **열기**
- **시스템 설정 → 개인정보 보호 및 보안 → 그래도 열기**
- 터미널에서:

  ```sh
  xattr -dr com.apple.quarantine /Applications/GBrain-Dock.app
  ```

## 첫 실행

짧은 안내가 지식 저장소를 설명하고 사용 방식을 물은 뒤, 이미 된 것은 확인하면서 단계를 하나씩 진행합니다.

<p><img src="docs/images/first-run.gif" alt="첫 실행 안내: 지식 저장소 설명과 사용 방식 선택" width="80%"></p>

이 앱은 팀 저장소에 참여합니다. 팀 저장소 자체는 누군가 운영하는 gbrain HTTP 서버입니다.

## 하는 일

처음 실행하면 사용할 LLM을 묻고, 아래 단계를 스스로 진행합니다(5~10분, 대부분 다운로드 시간). 이미 된 단계는 건너뜁니다.

| 단계 | 내용 |
|---|---|
| 점검·포트 | 빠진 것을 찾고, 3131/3132 포트를 다른 프로그램이 쓰면 빈 포트로 옮김 |
| bun, gbrain | 실행 환경을 내려받고 gbrain 설치(설정한 npm 미러 사용) |
| brain | brain을 만들고 고른 LLM을 쓰도록 gbrain 설정 |
| Ollama, 임베딩 모델 | 검색용 로컬 임베딩 모델 설치(약 2.3GB) |
| 서버 | `127.0.0.1`에서 gbrain 서버 시작 |
| AI 도구 | Claude Code·Codex·Antigravity·Cursor·omp·pi 프로필 중 직접 체크한 것만 연결 |
| 문서 폴더 | `~/gbrain`을 만들고 넣은 문서를 색인 |
| 자동 시작 | 로그인 때 시작(Windows Run 키, macOS LaunchAgent) |

이후 5분마다 점검하고 멈춘 것을 복구합니다. 처음 설정 후 AI 도구를 한 번 다시 시작하세요.

## 직접 설치하면 안 되나요?

됩니다. gbrain은 일반 npm 패키지입니다. GBrain-Dock은 그중 틀리기 쉽고 계속 맞춰 두기 번거로운 부분을 대신합니다.

| 직접 하면 | GBrain-Dock |
|---|---|
| 런타임과 gbrain 설치, brain 생성, 서버 시작, 재부팅·비정상 종료 뒤에도 계속 실행 | 파일 하나 내려받기. 위 단계를 진행하고 5분마다 점검해 멈춘 것을 복구 |
| Ollama 설치, 임베딩 모델 받기, gbrain 연결 | 설정 과정에 포함. 제한된 네트워크용 프록시·CA·다운로드 미러 설정 제공 |
| AI 도구마다 MCP 설정을 편집하고 무엇을 바꿨는지 기억 | 먼저 미리보기, 표시된 블록 안에서만 편집, 백업과 수령 기록, 스위치로 다시 해제 |
| API 키를 평문 설정 파일이나 셸 프로필에 보관 | Windows DPAPI 또는 macOS 키체인에 저장, 화면에서는 마스킹, 로그에는 남기지 않음 |

## 나에게 맞을까요?

컴퓨터 한 대의 AI 도구들이 로컬 기억을 함께 쓰고, 필요하면 팀 저장소도 같이 검색하도록 만들었습니다. 아래에 해당하면 맞지 않을 수 있습니다.

- 이 앱으로 팀 저장소를 설치하고 운영해야 한다: 이 앱은 참여만 하고 만들지는 않습니다([#63](https://github.com/Cassiiopeia/gbrain-dock/issues/63)).
- Linux를 쓴다: Linux 빌드가 없습니다([#13](https://github.com/Cassiiopeia/gbrain-dock/issues/13)).
- 지금 당장 서명된 Windows 바이너리가 필요하다: exe는 코드 서명이 없습니다([#12](https://github.com/Cassiiopeia/gbrain-dock/issues/12)). macOS 앱은 서명과 공증이 되어 있습니다.

## 기능

| 화면 | 내용 |
|---|---|
| **기억** | brain에 쌓인 내용을 뜻으로 찾거나 정확한 낱말로 찾고, 개수를 고르고, 페이지를 열어 지울 수 있습니다. |
| **문서 폴더** | 폴더를 일정에 맞춰 색인합니다. **추천 폴더 찾기**는 PC의 문서 폴더를 찾아 묶어 줍니다. 폴더 경로·개수·파일 이름만 보며 파일 내용은 읽지 않습니다. |
| **세션** | AI 도구의 대화를 저장하고, AI 모델을 연결하면 백그라운드에서 요약합니다(여러 개 동시, 대체 모델 지원). 실패한 요약은 이유와 함께 표시되고, 오래된 원본 세션은 정리됩니다. |
| **지난 대화 불러오기** | 예전 omp, pi, Claude Code, Codex, Antigravity CLI 세션을 brain 페이지로 가져옵니다. 파일 크기 제한은 없고, 한 줄이 2백만 자를 넘으면 그 줄은 건너뜁니다. |
| **Brain** | 팀 brain(gbrain HTTP 서버)을 하나 이상 연결해 내 brain 과 함께 검색합니다. 관리자라면 사람별·프로젝트별 키를 발급·변경·폐기합니다. 팀 brain 은 조회만 하고 요약과 색인은 내 PC에서만 합니다. |
| **AI 도구** | PC의 Claude Code, Codex, Antigravity, Cursor, omp, pi 프로필을 찾아 미리 보기 후 연결하고, 다시 끊을 수 있습니다. |
| **업데이트** | Windows에서는 GBrain-Dock이 GitHub Releases에서 스스로 업데이트하고(자동 또는 수동, 롤백 지원), macOS도 서명된 앱은 스스로 바꿉니다(안 되면 새 dmg를 내려받습니다). gbrain은 백업 후 업데이트하며 실패하면 되돌립니다. |
| **로그, 트레이** | 합쳐 보는 로그와 비밀을 가린 내보내기, 상태·열기·의견·종료가 있는 트레이 아이콘. |
| **의견 보내기** | 시스템 정보와 스크린샷이 채워진 GitHub 이슈를 엽니다. |
| **제거** | **설정 → 전체 삭제**(또는 Windows **설정 → 앱**): 먼저 계획을 보여 주고, GBrain-Dock이 만든 것만 지우며, 지우기 전에 백업하고, 끝나면 남은 것이 없는지 확인합니다. |

## LLM 고르기

### 키 없이 시작

처음 설정에서는 모델도 키도 묻지 않습니다. gbrain의 키워드·그래프 검색은 모델 없이 동작하고, 생각하는 일은 MCP 연결을 통해 직접 쓰는 Claude Code, Codex, omp, pi가 맡습니다. 모델은 GBrain-Dock이 직접 돌리는 백그라운드 기능(작업 요약, 사실 자동 추출)에만 쓰이며, 아래에서 제공자를 고를 때까지 꺼져 있습니다. 모델이 비어 있어 못 쓰는 화면에는 이유와 이 설정으로 가는 링크가 보입니다.

### AI 도구

설정은 각 도구를 찾아서(기본 폴더, 모든 `~/.claude-*` / `~/.codex-*` / `~/.gemini-*` 프로필, `CLAUDE_CONFIG_DIR` / `CODEX_HOME`) 찾은 것에 체크를 달아 보여 주고, 한 번의 확인으로 연결합니다. 설치되지 않은 도구는 오류가 아니라 "설치 안 됨"으로 표시합니다. 두 번 연결해도 달라지는 것이 없고, 연결을 끊으면 gbrain-dock이 쓴 파일을 되돌리며 사용자의 MCP 항목과 주석은 그대로 둡니다. 파일은 gbrain-dock이 만들었고 다른 내용이 없을 때만 지웁니다.

| 도구 | MCP 연결 | 기억 불러오기와 저장 | 참고 |
|---|---|---|---|
| Claude Code | `~/.claude.json`의 `mcpServers.gbrain` | 기억 먼저 찾기 지침, 대화는 GBrain-Dock이 세션 파일에서 저장 | `claude mcp list`에 Connected로 보임 |
| Codex | `config.toml`의 표시된 블록 | 기억 먼저 찾기 지침, 대화는 GBrain-Dock이 세션 파일에서 저장 | 질문하려면 `codex login`이 먼저 필요 |
| omp | 프로필의 `mcp.json` | 기억 확장과 지침 블록 | `PATH`에 `bun` 필요(macOS, Linux): 추가할 줄을 보여 줌. 셸 프로필은 AI 도구 연결 화면에서 직접 추가할 때만 바뀜(macOS, 되돌리기 가능) |
| pi | 프로필의 `mcp.json` | 기억 확장과 지침 블록 | `pi mcp add`가 없는 pi 버전은 MCP 클라이언트가 없어 기억 확장만 동작 |
| Antigravity | `~/.gemini/config/mcp_config.json`의 `mcpServers.gbrain` | `GEMINI.md`에 기억 먼저 찾기 지침. 대화는 자동 저장되지 않음 | 실제 설치본으로는 아직 확인하지 않음 |
| Cursor | `~/.cursor/mcp.json`의 `mcpServers.gbrain` | MCP만 연결. 전역 규칙 파일이 없음 | 프로젝트 규칙은 그 프로젝트에서 `gbrain setup cursor` |

**대화 저장**은 첫 설정 마지막에 켭니다(업데이트한 경우는 대시보드에서). 켜면 나와 도구가 주고받은 말을 대화가 끝나고 몇 분 안에 저장합니다. Cursor와 Antigravity 대화는 자동 저장되지 않습니다(지난 Antigravity CLI 대화는 불러올 수 있습니다).

`bun scripts/e2e-tools.ts --brain`은 실제 프로필을 건드리지 않고 임시 홈에서 이 확인을 되풀이합니다.

### 제공자

설정 화면과 **설정 → LLM**에 아래 제공자가 있습니다. API 키는 가려서 보여 주고(눈 버튼으로 보기), Windows DPAPI 또는 macOS 키체인에 저장합니다.

| 분류 | 제공자 | 필요한 것 | gbrain 모델 접두사 |
|---|---|---|---|
| 상용 | OpenAI | API 키 | `openai:` |
| 상용 | Anthropic | API 키 | `anthropic:` |
| 상용 | Google Gemini | API 키 | `google:` |
| 상용 | claude CLI | 로그인된 `claude` | `claude-cli:` |
| 게이트웨이 | OpenAI 호환 엔드포인트 | 기본 URL, 대개 키 | `openai:` + 기본 URL |
| 게이트웨이 | Google 호환 엔드포인트 | 기본 URL, 대개 키 | `google:` + 기본 URL |
| 로컬·공유 | Ollama | 이 컴퓨터 또는 다른 컴퓨터의 Ollama | `ollama:` |

키를 넣으면 제공자에서 모델 목록을 가져옵니다. **연결 테스트**는 짧은 프롬프트를 하나 보내 답, 모델, 걸린 시간을 보여 줍니다. 제공자별 설명: [docs/providers.md](docs/providers.md).

### 자체 모델 게이트웨이 예시

대부분의 자체 게이트웨이(vLLM, LiteLLM, Azure OpenAI 프록시 등)는 OpenAI API를 씁니다. **OpenAI 호환 엔드포인트**를 고르고:

| 항목 | 예 |
|---|---|
| 기본 URL | `https://llm.example.internal/v1` |
| 모델 | `my-gateway/model-a` |
| API 키 | 게이트웨이가 발급한 키 |

필요하면 **설정 → 네트워크**에서 프록시, 프록시 제외 목록, CA 파일, npm 레지스트리 미러, Ollama 다운로드 미러, (최후 수단으로) TLS 검증 끄기를 설정합니다. 완전 폐쇄망 안내: [docs/closed-networks.md](docs/closed-networks.md).

### `claude -p` 사용

[Claude Code](https://docs.claude.com/en/docs/claude-code)가 설치되어 로그인되어 있다면 **claude CLI**를 고르세요. 요약과 검색어 확장에 `claude -p`를 써서 별도 API 키가 필요 없습니다. `claude`가 `PATH`에 없으면 같은 화면에서 경로를 지정합니다. 자세히: [docs/claude-cli.md](docs/claude-cli.md).

## 사용

- **관리 화면**: 트레이 아이콘 클릭(Windows) 또는 GBrain-Dock을 다시 실행.
- **찾기**: **기억**에서 뜻으로, 또는 정확한 낱말로 찾습니다.
- **문서 추가**: **문서 폴더**에서 폴더를 추가하거나(**추천 폴더 찾기** 사용 가능) `~/gbrain`에 파일을 넣습니다.
- **지난 대화 가져오기**: **세션 → 지난 대화 불러오기**.
- **AI 도구 연결 끄기**: **AI 도구**에서 프로필 스위치를 끕니다. 다시 연결하지 않습니다.
- **업데이트**: **설정**에서 켜면 자동, 수동은 `gbrain-dock update --apply`(Windows). macOS는 업데이트 화면의 **지금 업데이트**를 씁니다. 0.35.x 이하는 새 dmg를 한 번 직접 받아야 합니다.
- **의견 보내기**: 머리글이나 트레이 메뉴의 **의견 보내기**가 내용이 채워진 GitHub 이슈를 엽니다.
- **자동 시작 끄기**: **설정** 또는 트레이 메뉴.

### 명령줄

같은 실행 파일이 CLI입니다. Windows는 `%LOCALAPPDATA%\gbrain-dock\gbrain-dock.exe`, macOS는 `/Applications/GBrain-Dock.app/Contents/MacOS/gbrain-dock`.

> Windows 의 exe 는 창 프로그램이라 자체 콘솔이 없습니다. 실행한 터미널에 출력은 하지만 cmd 와 PowerShell 은 끝날 때까지 기다리지 않고, 그냥 실행하면 `%ERRORLEVEL%` 도 설정되지 않습니다. 스크립트에서는 파이프로 받거나(`gbrain-dock doctor | Out-String`) `start /wait` / `Start-Process -Wait` 를 쓰세요.

> `config.json` 을 직접 고치거나 아래 명령을 손으로 입력할 필요가 없습니다. 설정 화면에서 바꾸거나 AI 에이전트에게 말하면 에이전트가 명령을 실행합니다. 명령은 에이전트와 스크립트용입니다. 키와 토큰은 채팅이 아니라 화면에서 넣으세요.

```sh
gbrain-dock doctor                         # 전체 점검, 실패 항목마다 다음 명령 안내
gbrain-dock config                         # config.json 보기
gbrain-dock config --set network.proxy=http://proxy.example.internal:8080 --apply
gbrain-dock secret set api-key --stdin --apply   # 키는 표준 입력으로만
gbrain-dock update --apply                 # 최신 릴리스 설치(Windows)
gbrain-dock harness remove --apply         # AI 도구 연결 해제(GBrain-Dock이 넣은 것만)
gbrain-dock harness replace --harness claude-code --profile <폴더> --apply   # 도구가 직접 둔 gbrain 항목을 GBrain-Dock 것으로 교체(파일을 먼저 백업)
gbrain-dock harness restore --harness claude-code --profile <폴더> --apply   # 백업에서 그 항목을 되돌림
gbrain-dock help
```

로그는 `~/.gbrain-dock/logs/`에 있고, **로그** 화면에서도 볼 수 있습니다.

## 문제 해결

| 증상 | 해결 |
|---|---|
| `unable to get local issuer certificate`, `SELF_SIGNED_CERT_IN_CHAIN` | 네트워크가 TLS를 검사합니다. **설정 → 네트워크**에 그 네트워크의 CA를 넣거나 `gbrain-dock config --set paths.caFile=/경로/ca.pem --apply` |
| 설정 단계 실패 | **다시 시도**(그 단계부터) 또는 **수동 안내** |
| "포트 사용 중" | `gbrain-dock config --set port=<빈 포트> --apply` |
| AI 도구에서 brain이 안 보임 | 그 도구를 완전히 종료 후 다시 시작 |
| Ollama·임베딩 모델 다운로드 실패 | **설정 → 네트워크**에 Ollama 미러를 넣거나 Ollama를 직접 설치하고 `paths.ollama` 설정 |
| 이 컴퓨터에 다른 프로그램용 `DATABASE_URL`이 설정돼 있음 | 그 변수 없이 앱을 시작 |
| 그 밖 | `gbrain-dock doctor`, 그리고 `~/.gbrain-dock/logs/` |

## 제거

앱의 **설정 → 전체 삭제**(macOS·Windows) 또는 `gbrain-dock uninstall --apply`를 쓰세요. Windows는 **설정 → 앱 → 설치된 앱 → GBrain-Dock → 제거**에서도 같은 선택지가 나옵니다. 먼저 계획을 보여 줍니다. 무엇을 지우는지, 무엇을 남기고 왜 남기는지, 백업이 어디에 생기는지입니다.

| 선택 | 지워지는 것 |
|---|---|
| 추가 항목 없음(기본) | 프로그램, 자동 시작, 트레이, 시작 메뉴 항목, GBrain-Dock이 넣은 AI 도구 연결. 설정·brain·Ollama는 남아 다시 설치하면 이어서 쓸 수 있습니다 |
| 설정과 API 키 | `~/.gbrain-dock/`에서 `backups` 폴더를 뺀 나머지 (`--remove-data`) |
| 백업 | `~/.gbrain-dock/backups/`, gbrain 업데이트 전 brain과 AI 도구 원본 파일. 되돌릴 수 없습니다 (`--remove-backups`) |
| brain | `~/.gbrain/`, 저장된 페이지와 기억. 되돌릴 수 없습니다 (`--remove-brain`) |
| Ollama와 모델 | GBrain-Dock이 설치한 Ollama와 모델 폴더. `~/.ollama`의 나머지(키)는 남습니다 (`--remove-ollama`) |

- GBrain-Dock이 만든 것만 지웁니다. 원래 쓰던 gbrain·Ollama·문서 폴더·AI 도구 항목은 위 옵션을 켜도 남고, 계획에 항목별 이유가 나옵니다.
- 데이터를 지우기 전에 `~/gbrain-dock-uninstall-backup-<시각>/`에 복사본을 만듭니다. 디스크 여유가 모자라면 아무것도 지우지 않고 부족한 용량을 알려 줍니다.
- 끝나면 남은 것(파일, 로그인 항목, 실행 중인 프로세스)을 확인해 지우지 못한 것을 알려 줍니다.
- `--apply` 없이 `gbrain-dock uninstall`을 실행하면 계획만 보여 줍니다.

**macOS: 앱을 휴지통으로 끌어다 버리기만 하지 마세요.** 그 뒤에는 아무것도 실행되지 않아 로그인 항목과 AI 도구 연결이 남습니다. 먼저 **설정 → 전체 삭제**를 쓰고 앱을 휴지통에 버리세요. 이미 끌어다 버렸다면 한 줄이면 됩니다.

```sh
curl -fsSL https://raw.githubusercontent.com/Cassiiopeia/gbrain-dock/main/scripts/uninstall-mac.sh | sh
```

최신 릴리스를 받아 sha256을 확인하고, 계획을 보여 준 뒤 지우기 전에 한 번 더 묻습니다.

## 안전

- GBrain-Dock은 자기가 넣은 것만 고치고 지웁니다. 사용자가 만든 연결과 손으로 고친 파일은 건드리지 않습니다.
- 파일을 바꾸기 전에 `~/.gbrain-dock/backups/`에 백업합니다.
- gbrain을 업데이트하기 전에 brain을 `~/.gbrain-dock/backups/`에 복사합니다(PostgreSQL이면 덤프). 디스크가 가득 차는 등으로 복사하지 못하면 아무것도 바꾸지 않고 화면에 이유를 알립니다. 이 자동 백업은 최근 두 개만 보관합니다(PostgreSQL은 세 개). 직접 만든 백업은 세지도 지우지도 않습니다. GBrain-Dock 자체의 업데이트는 brain을 건드리지 않습니다.
- gbrain 서버와 관리 화면은 `127.0.0.1`에서만 열립니다.
- 키는 출력하거나 로그에 남기지 않습니다. 취약점 제보: [SECURITY.md](SECURITY.md).

## 문서

전체 사이트: **https://cassiiopeia.github.io/gbrain-dock/**

- [LLM 제공자](docs/providers.md)
- [폐쇄망·제한된 네트워크](docs/closed-networks.md)
- [맞춤 설정과 무인 설치(영어)](docs/custom-setup.md)
- [릴리스와 업데이트 피드](docs/release.md)
- [claude CLI 사용](docs/claude-cli.md)
- [구조](docs/architecture.md)
- [서드파티 고지(영어)](docs/third-party-notices.md)
- [기여 안내](CONTRIBUTING.md)(언어 추가 방법 포함)

## 라이선스

[MIT](LICENSE). 

<sub>gbrain은 garrytan의 별도 프로젝트이며 자체 라이선스를 가집니다. GBrain-Dock은 독립 프로젝트입니다.</sub>
