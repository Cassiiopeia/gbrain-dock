# 截图与安装

GBrain-Dock 一键安装 gbrain、保持运行、连接你的 AI 工具并总结会话，封闭网络中同样可用。

## 截图

<div class="shot"><img src="/images/dashboard-zh-CN.png" alt="状态仪表盘"></div>

<div class="shot"><img src="/images/first-run.gif" alt="首次运行：自动安装的各个步骤"></div>

<div class="shots">
<figure><img src="/images/harnesses.png" alt="AI 工具：变更前先预览"><figcaption>AI 工具：变更前先预览</figcaption></figure>
<figure><img src="/images/onboarding.png" alt="初始设置：选择 LLM 并自动安装"><figcaption>初始设置：选择 LLM 并自动安装</figcaption></figure>
<figure><img src="/images/folders.png" alt="按计划索引的文档文件夹"><figcaption>按计划索引的文档文件夹</figcaption></figure>
<figure><img src="/images/settings.png" alt="设置：端口、语言、公司网络"><figcaption>设置：端口、语言、公司网络</figcaption></figure>
</div>

## 安装 {#install}

<div class="downloads">
<a href="https://github.com/Cassiiopeia/gbrain-dock/releases/latest/download/gbrain-dock.exe">Windows (.exe)</a>
<a class="alt" href="https://github.com/Cassiiopeia/gbrain-dock/releases/latest">macOS (.dmg)</a>
</div>

### Windows 10/11 (x64)

1. 从最新发布页下载 `gbrain-dock.exe`。
2. 双击运行，它会把自己复制到 `%LOCALAPPDATA%\gbrain-dock\` 并打开设置页面。
3. 选择 LLM 提供方，点击**测试连接**，然后**保存**。

exe 没有代码签名，SmartScreen 可能给出警告：选择**更多信息 → 仍要运行**。可用同一发布页的 `gbrain-dock.exe.sha256` 校验。

### macOS 12+（Apple Silicon 或 Intel，实验性）

1. 下载 `GBrain-Dock-<version>-macos-arm64.dmg`（Apple Silicon）或 `-macos-x64.dmg`（Intel）。
2. 打开 dmg，把 **GBrain-Dock** 拖到**应用程序**。
3. 启动后设置页面会在默认浏览器中打开。

发布版 dmg 使用 Developer ID 证书签名并经公证，首次启动无需任何额外操作。公证上线之前的版本以及 fork 自行构建的版本只有 ad-hoc 签名，这种情况请右键 → **打开**，或运行 `xattr -dr com.apple.quarantine /Applications/GBrain-Dock.app`。

## 封闭网络

处于代理、TLS 检查或无法直连互联网的环境？GBrain-Dock 发出的所有请求及其启动的所有进程都遵循这些设置。

- 代理与 no-proxy 列表
- 公司 CA 文件（万不得已才关闭 TLS 校验）
- npm 仓库镜像与 Ollama 下载镜像
- 使用其他电脑上的远程 Ollama 做嵌入
- 支持令牌的自建更新源

[阅读封闭网络指南 →](/docs/closed-networks)
