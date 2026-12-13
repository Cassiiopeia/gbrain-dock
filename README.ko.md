# GBrain-Dock

**[gbrain](https://github.com/garrytan/gbrain)용 비공식 데스크톱 콘솔입니다.** 컴퓨터 한 대에 gbrain을 설치하고 계속 실행되게 관리하며, 그 컴퓨터의 AI 코딩 도구를 gbrain에 연결합니다. gbrain 프로젝트와는 관계가 없습니다.

[English](README.md) | 한국어 | [简体中文](README.zh-CN.md)

**웹사이트와 문서: https://cassiiopeia.github.io/gbrain-dock/**

[![CI](https://github.com/Cassiiopeia/gbrain-dock/actions/workflows/ci.yml/badge.svg)](https://github.com/Cassiiopeia/gbrain-dock/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Cassiiopeia/gbrain-dock?sort=semver)](https://github.com/Cassiiopeia/gbrain-dock/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Platforms](https://img.shields.io/badge/platform-Windows%20x64%20%7C%20macOS%20arm64%20%7C%20macOS%20x64-lightgrey)

- **컴퓨터 한 대에 brain 하나.** 노트와 대화 기록은 내 컴퓨터에만 있고, gbrain 서버는 `127.0.0.1`에서만 열립니다.
- **어떤 LLM이든.** OpenAI가 기본: 키를 붙여 넣고 목록에서 모델을 고른 뒤 연결을 테스트합니다. Anthropic, Google Gemini, `claude` CLI(`claude -p`), 로컬·원격 Ollama, 직접 운영하는 OpenAI·Gemini 호환 게이트웨이도 됩니다.
- **폐쇄망에서도 동작.** 프록시, 사내 CA, TLS 검증 끄기, npm 레지스트리 미러, Ollama 다운로드 미러를 설정할 수 있습니다.
- **관리자 권한 불필요.** 모두 사용자 폴더에 설치됩니다.

> **상태: 초기 버전.** 지원 플랫폼은 Windows입니다. macOS 빌드도 있지만 실험 단계입니다: 메뉴 막대 아이콘이 아직 없어 관리 화면이 브라우저로 열리고, Ollama 설치와 제자리 업데이트는 Windows에서만 됩니다. 관리 화면, 트레이, CLI는 영어·중국어 간체·한국어를 지원합니다(설정 → 언어, 또는 `gbrain-dock config --set language=ko --apply`).

![상태 대시보드: 상시 점검, gbrain 서버, Ollama, 임베딩 모델, LLM](docs/images/dashboard-ko.png)

<details>
<summary>화면 더 보기 (영어 화면)</summary>

<p><img src="docs/images/first-run.gif" alt="첫 실행: 자동 설치 진행 과정" width="70%"></p>

<p>
<img src="docs/images/onboarding.png" alt="초기 설정" width="49%">
<img src="docs/images/harnesses.png" alt="AI 도구 연결" width="49%">
<img src="docs/images/folders.png" alt="문서 폴더" width="49%">
<img src="docs/images/settings.png" alt="설정" width="49%">
</p>

</details>

## 하는 일

처음 실행하면 사용할 LLM을 묻고, 아래 단계를 스스로 진행합니다(5~10분, 대부분 다운로드 시간). 이미 된 단계는 건너뜁니다.

| 단계 | 내용 |
|---|---|
| 점검·포트 | 빠진 것을 찾고, 3131/3132 포트를 다른 프로그램이 쓰면 빈 포트로 옮김 |
| bun, gbrain | 실행 환경을 내려받고 gbrain 설치(설정한 npm 미러 사용) |
| brain | brain을 만들고 고른 LLM을 쓰도록 gbrain 설정 |
| Ollama, 임베딩 모델 | 검색용 로컬 임베딩 모델 설치(약 2.3GB) |
| 서버 | `127.0.0.1`에서 gbrain 서버 시작 |
| AI 도구 | 찾은 Claude Code·Codex·Cursor·omp·pi 프로필 연결 |
| 문서 폴더 | `~/gbrain`을 만들고 넣은 문서를 색인 |
| 자동 시작 | 로그인 때 시작(Windows Run 키, macOS LaunchAgent) |

이후 5분마다 점검하고 멈춘 것을 복구합니다. 처음 설정 후 AI 도구를 한 번 다시 시작하세요.

## 직접 설치하면 안 되나요?

됩니다. gbrain은 일반 npm 패키지입니다. GBrain-Dock은 그중 틀리기 쉽고 계속 맞춰 두기 번거로운 부분을 대신합니다.

| 직접 하면 | GBrain-Dock |
|---|---|
| 런타임과 gbrain 설치, brain 생성, 서버 시작, 재부팅·비정상 종료 뒤에도 계속 실행 | 파일 하나 내려받기. 위 단계를 진행하고 5분마다 점검해 멈춘 것을 복구 |
| Ollama 설치, 임베딩 모델 받기, gbrain 연결 | 설정 과정에 포함. 사내망용 프록시·CA·다운로드 미러 설정 제공 |
| AI 도구마다 MCP 설정을 편집하고 무엇을 바꿨는지 기억 | 먼저 미리보기, 표시된 블록 안에서만 편집, 백업과 수령 기록, 스위치로 다시 해제 |
| API 키를 평문 설정 파일이나 셸 프로필에 보관 | Windows DPAPI 또는 macOS 키체인에 저장, 화면에서는 마스킹, 로그에는 남기지 않음 |

## 나에게 맞을까요?

컴퓨터 한 대에서 쓰는 AI 도구들이 로컬 기억을 함께 쓰게 하려는 한 사람을 위해 만들었습니다. 아래에 해당하면 맞지 않을 수 있습니다.

- 팀이 brain 하나를 공유해야 한다: 서버는 `127.0.0.1`에서만 열립니다.
- Linux를 쓴다: 아직 Linux 빌드가 없습니다([#13](https://github.com/Cassiiopeia/gbrain-dock/issues/13)).
- 지금 당장 서명된 바이너리가 필요하다: exe는 코드 서명이 없고 앱은 공증되지 않았습니다([#12](https://github.com/Cassiiopeia/gbrain-dock/issues/12)).

## 기능

| 화면 | 내용 |
|---|---|
| **기억** | brain에 쌓인 내용을 뜻으로 찾거나 정확한 낱말로 찾고, 개수를 고르고, 페이지를 열어 지울 수 있습니다. |
| **문서 폴더** | 폴더를 일정에 맞춰 색인합니다. **추천 폴더 찾기**는 PC의 문서 폴더를 찾아 묶어 줍니다. 폴더 경로·개수·파일 이름만 보며 파일 내용은 읽지 않습니다. |
| **세션** | AI 도구의 대화를 저장하고 백그라운드에서 요약합니다(여러 개 동시, 대체 모델 지원). 실패한 요약은 이유와 함께 표시되고, 오래된 원본 세션은 정리됩니다. |
| **지난 대화 불러오기** | 예전 omp, pi, Claude Code, Codex 세션을 brain 페이지로 가져옵니다. |
| **Brain** | 팀 brain(gbrain HTTP 서버)을 하나 이상 연결해 내 brain 과 함께 검색합니다. 관리자라면 사람별·프로젝트별 키를 발급·변경·폐기합니다. 팀 brain 은 조회만 하고 요약과 색인은 내 PC에서만 합니다. |
| **AI 도구** | PC의 Claude Code, Codex, Cursor, omp, pi 프로필을 찾아 미리 보기 후 연결하고, 다시 끊을 수 있습니다. |
| **업데이트** | GBrain-Dock은 GitHub Releases에서 스스로 업데이트하고(자동 또는 수동, 롤백 지원), gbrain은 백업 후 업데이트하며 실패하면 되돌립니다. |
| **로그, 트레이** | 합쳐 보는 로그와 비밀을 가린 내보내기, 상태·열기·의견·종료가 있는 트레이 아이콘. |
| **의견 보내기** | 시스템 정보와 스크린샷이 채워진 GitHub 이슈를 엽니다. |
| **제거** | Windows **설정 → 앱**에서: 프로그램만 제거(권장) 또는 설정·brain·Ollama까지 제거. |

## 빠른 시작

### Windows 10/11 (x64)

1. [최신 릴리스](https://github.com/Cassiiopeia/gbrain-dock/releases/latest)에서 `gbrain-dock.exe`를 받습니다.
2. 더블클릭합니다. `%LOCALAPPDATA%\gbrain-dock\`에 자신을 복사하고 설정 화면을 엽니다.
3. LLM 제공자를 고르고 **연결 테스트** 후 **저장**합니다.

코드 서명이 없어 SmartScreen이 경고할 수 있습니다. **추가 정보 → 실행**을 누르세요. 같은 릴리스의 `gbrain-dock.exe.sha256`으로 확인할 수 있습니다.

### macOS 12 이상 (Apple Silicon, Intel, 실험 단계)

macOS 빌드는 Windows 버전과 함께 개발 중인 실험 단계라 거친 부분이 있을 수 있습니다.

1. [최신 릴리스](https://github.com/Cassiiopeia/gbrain-dock/releases/latest)에서 `GBrain-Dock-<버전>-macos-arm64.dmg`(Apple Silicon) 또는 `-macos-x64.dmg`(Intel)를 받습니다.
2. dmg를 열고 **GBrain-Dock**을 **응용 프로그램**으로 끕니다.
3. 실행하면 기본 브라우저에 설정 화면이 열립니다.
4. 지금은 [Ollama](https://ollama.com/download)를 직접 설치하세요. Ollama 자동 설치는 아직 Windows만 지원합니다.

#### macOS: 처음 실행 (Gatekeeper)

앱은 ad-hoc 서명만 되어 있고 Apple 공증을 받지 않아 처음 실행이 "확인되지 않은 개발자" 메시지로 막힙니다. 아래 중 하나를 한 번 하세요.

- Finder에서 **GBrain-Dock 우클릭 → 열기**, 대화상자에서 **열기**
- **시스템 설정 → 개인정보 보호 및 보안 → 그래도 열기**
- 터미널에서:

  ```sh
  xattr -dr com.apple.quarantine /Applications/GBrain-Dock.app
  ```

## LLM 고르기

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

### 사내 LLM 예시

대부분의 사내 게이트웨이(vLLM, LiteLLM, Azure OpenAI 프록시 등)는 OpenAI API를 씁니다. **OpenAI 호환 엔드포인트**를 고르고:

| 항목 | 예 |
|---|---|
| 기본 URL | `https://llm.example.internal/v1` |
| 모델 | `company/model-a` |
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
- **업데이트**: **설정**에서 켜면 자동, 수동은 `gbrain-dock update --apply`.
- **의견 보내기**: 머리글이나 트레이 메뉴의 **의견 보내기**가 내용이 채워진 GitHub 이슈를 엽니다.
- **자동 시작 끄기**: **설정** 또는 트레이 메뉴.

### 명령줄

같은 실행 파일이 CLI입니다. Windows는 `%LOCALAPPDATA%\gbrain-dock\gbrain-dock.exe`, macOS는 `/Applications/GBrain-Dock.app/Contents/MacOS/gbrain-dock`.

> `config.json` 을 직접 고치거나 아래 명령을 손으로 입력할 필요가 없습니다. 설정 화면에서 바꾸거나 AI 에이전트에게 말하면 에이전트가 명령을 실행합니다. 명령은 에이전트와 스크립트용입니다. 키와 토큰은 채팅이 아니라 화면에서 넣으세요.

```sh
gbrain-dock doctor                         # 전체 점검, 실패 항목마다 다음 명령 안내
gbrain-dock config                         # config.json 보기
gbrain-dock config --set network.proxy=http://proxy.example.internal:8080 --apply
gbrain-dock secret set api-key --stdin --apply   # 키는 표준 입력으로만
gbrain-dock update --apply                 # 최신 릴리스 설치(Windows)
gbrain-dock harness remove --apply         # AI 도구 연결 해제(GBrain-Dock이 넣은 것만)
gbrain-dock help
```

로그는 `~/.gbrain-dock/logs/`에 있고, **로그** 화면에서도 볼 수 있습니다.

## 문제 해결

| 증상 | 해결 |
|---|---|
| `unable to get local issuer certificate`, `SELF_SIGNED_CERT_IN_CHAIN` | 네트워크가 TLS를 검사합니다. **설정 → 네트워크**에 사내 CA를 넣거나 `gbrain-dock config --set paths.caFile=/경로/ca.pem --apply` |
| 설정 단계 실패 | **다시 시도**(그 단계부터) 또는 **수동 안내** |
| "포트 사용 중" | `gbrain-dock config --set port=<빈 포트> --apply` |
| AI 도구에서 brain이 안 보임 | 그 도구를 완전히 종료 후 다시 시작 |
| Ollama·임베딩 모델 다운로드 실패 | **설정 → 네트워크**에 Ollama 미러를 넣거나 Ollama를 직접 설치하고 `paths.ollama` 설정 |
| 그 밖 | `gbrain-dock doctor`, 그리고 `~/.gbrain-dock/logs/` |

## 제거

Windows: **설정 → 앱 → 설치된 앱 → GBrain-Dock → 제거**, 또는 `gbrain-dock uninstall --apply`. 창에서 함께 지울 것을 고릅니다.

| 선택 | 지워지는 것 |
|---|---|
| 추가 항목 없음(권장) | 프로그램, 자동 시작, 트레이, 시작 메뉴 항목. 설정·brain·Ollama는 남아 다시 설치하면 이어서 쓸 수 있습니다 |
| 설정과 API 키 | `~/.gbrain-dock/` (`--remove-data`) |
| brain | `~/.gbrain/`, 저장된 페이지와 기억. 되돌릴 수 없습니다 (`--remove-brain`) |
| Ollama와 모델 | GBrain-Dock이 설치한 Ollama (`--remove-ollama`) |

`--apply` 없이 `gbrain-dock uninstall`을 실행하면 무엇을 지우는지 미리 보여 줍니다. macOS에서는 앱을 종료하고 `/Applications/GBrain-Dock.app`을 지우세요. 먼저 `gbrain-dock harness remove --apply`로 AI 도구 연결을 해제합니다.

## 안전

- GBrain-Dock은 자기가 넣은 것만 고치고 지웁니다. 사용자가 만든 연결과 손으로 고친 파일은 건드리지 않습니다.
- 파일을 바꾸기 전에 `~/.gbrain-dock/backups/`에 백업합니다.
- gbrain 서버와 관리 화면은 `127.0.0.1`에서만 열립니다.
- 키는 출력하거나 로그에 남기지 않습니다. 취약점 제보: [SECURITY.md](SECURITY.md).

## 문서

전체 사이트: **https://cassiiopeia.github.io/gbrain-dock/**

- [LLM 제공자](docs/providers.md)
- [폐쇄망·사내망](docs/closed-networks.md)
- [릴리스와 업데이트 피드](docs/release.md)
- [claude CLI 사용](docs/claude-cli.md)
- [구조](docs/architecture.md)
- [서드파티 고지(영어)](docs/third-party-notices.md)
- [기여 안내](CONTRIBUTING.md)(언어 추가 방법 포함)

## 라이선스

[MIT](LICENSE). gbrain은 별도 라이선스를 가진 별개 프로젝트입니다.
