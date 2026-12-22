# 화면과 설치

GBrain-Dock은 gbrain을 한 번에 설치하고, 계속 실행되게 지키고, AI 도구를 연결하고, 세션을 저장합니다(AI 모델을 연결하면 요약도 합니다). 폐쇄망에서도 동작합니다.

## 화면

<div class="shot"><img src="/images/dashboard-ko.png" alt="상태 대시보드"></div>

<div class="shot"><img src="/images/first-run.gif" alt="첫 실행: 자동 설치 진행 과정"></div>

<div class="shots">
<figure><img src="/images/harnesses.png" alt="AI 도구: 변경 전 미리 보기"><figcaption>AI 도구: 변경 전 미리 보기</figcaption></figure>
<figure><img src="/images/onboarding.png" alt="초기 설정: LLM 선택과 자동 설치"><figcaption>초기 설정: LLM 선택과 자동 설치</figcaption></figure>
<figure><img src="/images/folders.png" alt="일정에 맞춰 색인하는 문서 폴더"><figcaption>일정에 맞춰 색인하는 문서 폴더</figcaption></figure>
<figure><img src="/images/settings.png" alt="설정: 포트, 언어, 사내 네트워크"><figcaption>설정: 포트, 언어, 사내 네트워크</figcaption></figure>
</div>

## 설치 {#install}

<div class="downloads">
<a href="https://github.com/Cassiiopeia/gbrain-dock/releases/latest/download/gbrain-dock.exe">Windows (.exe)</a>
<a class="alt" href="https://github.com/Cassiiopeia/gbrain-dock/releases/latest">macOS (.dmg)</a>
</div>

### Windows 10/11 (x64)

1. 최신 릴리스에서 `gbrain-dock.exe`를 내려받습니다.
2. 더블클릭하면 `%LOCALAPPDATA%\gbrain-dock\`에 스스로 복사하고 설정 화면을 엽니다.
3. LLM 제공자를 고르고 **연결 테스트** 후 **저장**을 누릅니다.

exe에 코드 서명이 없어 SmartScreen 경고가 나올 수 있습니다: **추가 정보 → 실행**을 선택하세요. 같은 릴리스의 `gbrain-dock.exe.sha256`으로 확인할 수 있습니다.

### macOS 12+ (Apple Silicon 또는 Intel, 실험 단계)

1. `GBrain-Dock-<version>-macos-arm64.dmg`(Apple Silicon) 또는 `-macos-x64.dmg`(Intel)를 내려받습니다.
2. dmg를 열어 **GBrain-Dock**을 **응용 프로그램**으로 끌어다 놓습니다.
3. 실행하면 기본 브라우저에서 설정 화면이 열립니다.

릴리스 dmg는 Developer ID 인증서로 서명되고 공증되어 처음 실행에 별도 조치가 필요 없습니다. 공증 도입 전 릴리스와 포크가 만든 빌드는 ad-hoc 서명만 있어, 이 경우에는 우클릭 → **열기**를 쓰거나 `xattr -dr com.apple.quarantine /Applications/GBrain-Dock.app`을 실행하세요.

## 폐쇄망

프록시, TLS 검사, 직접 인터넷이 없는 환경이어도 GBrain-Dock이 보내는 모든 요청과 시작하는 모든 프로세스가 아래 설정을 따릅니다.

- 프록시와 no-proxy 목록
- 사내 CA 파일 (최후 수단으로 TLS 검증 끄기)
- npm 레지스트리 미러, Ollama 다운로드 미러
- 임베딩용 다른 컴퓨터의 원격 Ollama
- 토큰을 지원하는 자체 업데이트 피드

[폐쇄망 가이드 보기 →](/docs/closed-networks)
