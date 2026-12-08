# GBrain-Dock

**[gbrain](https://github.com/garrytan/gbrain) 的非官方桌面控制台。** 它在一台电脑上安装 gbrain、保持其运行，并把这台电脑上的 AI 编程工具连接到 gbrain。本项目与 gbrain 项目无隶属关系。

[English](README.md) | [한국어](README.ko.md) | 简体中文

[![CI](https://github.com/Cassiiopeia/gbrain-dock/actions/workflows/ci.yml/badge.svg)](https://github.com/Cassiiopeia/gbrain-dock/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Cassiiopeia/gbrain-dock?sort=semver)](https://github.com/Cassiiopeia/gbrain-dock/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

- **一台电脑一个 brain。** 笔记和会话只保存在本机，gbrain 服务只监听 `127.0.0.1`。
- **任意 LLM。** OpenAI、Anthropic、Google Gemini、`claude` CLI（`claude -p`），或公司内部的 OpenAI / Gemini 兼容端点。
- **可在内网使用。** 代理、自定义 CA、TLS 校验开关、npm 镜像和 Ollama 下载镜像都可以配置。
- **无需管理员权限。** 全部安装在用户目录。

> **状态：早期版本。** 管理页面、托盘和命令行支持英文、简体中文和韩语（设置 → 语言，或 `gbrain-dock config --set language=zh-CN --apply`）。macOS 暂无菜单栏图标，管理页面在浏览器中打开。

![状态面板：持续检查、gbrain 服务、Ollama、嵌入模型和 LLM](docs/images/dashboard-zh-CN.png)

<details>
<summary>更多截图（英文界面）</summary>

<p><img src="docs/images/first-run.gif" alt="首次运行：自动安装过程" width="70%"></p>

<p>
<img src="docs/images/onboarding.png" alt="初始设置" width="49%">
<img src="docs/images/harnesses.png" alt="AI 工具连接" width="49%">
<img src="docs/images/folders.png" alt="文档目录" width="49%">
<img src="docs/images/settings.png" alt="设置" width="49%">
</p>

</details>

## 功能

首次启动时会询问使用哪个 LLM，然后自动完成以下步骤（5–10 分钟，大部分是下载）。已完成的步骤会跳过。

| 步骤 | 内容 |
|---|---|
| 检查与端口 | 找出缺少的组件；若 3131/3132 被占用则换到空闲端口 |
| bun、gbrain | 下载运行时并安装 gbrain（如已设置则走 npm 镜像） |
| Brain | 创建 brain，并让 gbrain 使用所选 LLM |
| Ollama、嵌入模型 | 安装用于搜索的本地嵌入模型（约 2.3 GB） |
| 服务 | 在 `127.0.0.1` 启动 gbrain 服务 |
| AI 工具 | 连接找到的 Claude Code、Codex、Cursor、omp、pi 配置 |
| 文档目录 | 创建 `~/gbrain` 并索引放入的文档 |
| 开机启动 | 登录时启动（Windows Run 键、macOS LaunchAgent） |

之后每 5 分钟检查一次并修复停止的组件。首次设置完成后请重启一次 AI 工具。

## 快速开始

### Windows 10/11（x64）

1. 从[最新发布](https://github.com/Cassiiopeia/gbrain-dock/releases/latest)下载 `gbrain-dock.exe`。
2. 双击运行。它会把自己复制到 `%LOCALAPPDATA%\gbrain-dock\` 并打开设置页面。
3. 选择 LLM 提供方，点击**测试连接**，然后**保存**。

由于 exe 未做代码签名，SmartScreen 可能会警告：选择**更多信息 → 仍要运行**。可以用同一发布中的 `gbrain-dock.exe.sha256` 校验下载。

### macOS 12+（Apple Silicon 或 Intel）

1. 从[最新发布](https://github.com/Cassiiopeia/gbrain-dock/releases/latest)下载 `GBrain-Dock-<版本>-macos-arm64.dmg`（Apple Silicon）或 `-macos-x64.dmg`（Intel）。
2. 打开 dmg，把 **GBrain-Dock** 拖到**应用程序**。
3. 启动后，设置页面会在默认浏览器中打开。
4. 目前请自行安装 [Ollama](https://ollama.com/download)；Ollama 自动安装暂时只支持 Windows。

#### macOS：首次启动（Gatekeeper）

应用只有 ad-hoc 签名，未经 Apple 公证，首次启动会提示"无法验证开发者"。任选其一执行一次：

- 在访达中**右键点击 GBrain-Dock → 打开**，再在对话框中点**打开**；
- **系统设置 → 隐私与安全性 → 仍要打开**；
- 或在终端执行：

  ```sh
  xattr -dr com.apple.quarantine /Applications/GBrain-Dock.app
  ```

## 选择 LLM

设置页面和**设置 → LLM**中提供以下选项。API 密钥会被遮盖显示（眼睛按钮可查看），并保存在 Windows DPAPI 或 macOS 钥匙串中。

| 分类 | 提供方 | 需要 | gbrain 模型前缀 |
|---|---|---|---|
| 商业 | OpenAI | API 密钥 | `openai:` |
| 商业 | Anthropic | API 密钥 | `anthropic:` |
| 商业 | Google Gemini | API 密钥 | `google:` |
| 商业 | claude CLI | 已登录的 `claude` | `claude-cli:` |
| 内部 | 自定义 OpenAI 兼容端点 | Base URL，通常还需密钥 | `openai:` + Base URL |
| 内部 | 自定义 Google 兼容端点 | Base URL，通常还需密钥 | `google:` + Base URL |
| 本地 | Ollama | 运行中的 Ollama | `ollama:` |

**测试连接**会发送一条简短提示，并显示回答、模型和耗时。各提供方说明见 [docs/providers.md](docs/providers.md)。

### 公司内部 LLM 示例

大多数内部网关（vLLM、LiteLLM、Azure OpenAI 代理等）都兼容 OpenAI API。选择**自定义 OpenAI 兼容端点**并填写：

| 字段 | 示例 |
|---|---|
| Base URL | `https://llm.example.internal/v1` |
| 模型 | `company/model-a` |
| API 密钥 | 网关签发的密钥 |

如有需要，在**设置 → 网络**中配置代理、不走代理列表、CA 文件、npm 镜像、Ollama 下载镜像，以及（万不得已时）关闭 TLS 校验。完全离线环境见 [docs/closed-networks.md](docs/closed-networks.md)。

### 使用 `claude -p`

如果已安装并登录 [Claude Code](https://docs.claude.com/en/docs/claude-code)，选择 **claude CLI** 即可。摘要和查询扩展会调用 `claude -p`，无需单独的 API 密钥。若 `claude` 不在 `PATH` 中，可在同一表单中填写路径。详见 [docs/claude-cli.md](docs/claude-cli.md)。

## 日常使用

- **管理页面**：点击托盘图标（Windows），或再次启动 GBrain-Dock。
- **添加文档**：在**文档目录**中添加目录，或把文件放入 `~/gbrain`。
- **断开某个 AI 工具**：在 **AI 工具**中关闭该配置的开关，之后不会再自动连接。
- **关闭开机启动**：在**设置**或托盘菜单中关闭。

### 命令行

同一个可执行文件也是 CLI。Windows 为 `%LOCALAPPDATA%\gbrain-dock\gbrain-dock.exe`，macOS 为 `/Applications/GBrain-Dock.app/Contents/MacOS/gbrain-dock`。

```sh
gbrain-dock doctor                         # 全面检查，每个失败项都会给出下一步命令
gbrain-dock config                         # 查看 config.json
gbrain-dock config --set network.proxy=http://proxy.example.internal:8080 --apply
gbrain-dock secret set api-key --stdin --apply   # 密钥只从标准输入读取
gbrain-dock update --apply                 # 安装最新发布（Windows）
gbrain-dock harness remove --apply         # 断开 AI 工具（只移除 GBrain-Dock 添加的内容）
gbrain-dock help
```

日志位于 `~/.gbrain-dock/logs/`。

## 故障排查

| 现象 | 解决 |
|---|---|
| `unable to get local issuer certificate`、`SELF_SIGNED_CERT_IN_CHAIN` | 网络在检查 TLS。在**设置 → 网络**中设置公司 CA，或 `gbrain-dock config --set paths.caFile=/path/ca.pem --apply` |
| 某个设置步骤失败 | 点**重试**（从该步骤继续）或**手动步骤** |
| "端口被占用" | `gbrain-dock config --set port=<空闲端口> --apply` |
| AI 工具看不到 brain | 完全退出该工具后重新启动 |
| Ollama 或嵌入模型下载失败 | 在**设置 → 网络**中设置 Ollama 镜像，或自行安装 Ollama 并设置 `paths.ollama` |
| 其他 | 运行 `gbrain-dock doctor`，查看 `~/.gbrain-dock/logs/` |

## 卸载

```sh
gbrain-dock harness remove --apply
gbrain-dock autostart off --apply
gbrain-dock serve --stop
```

然后删除 `%LOCALAPPDATA%\gbrain-dock\`（Windows）或 `/Applications/GBrain-Dock.app`（macOS）。设置和 brain（`~/.gbrain-dock/`、`~/.gbrain/`）、Ollama、bun 会保留，不需要时请自行删除。

## 安全

- GBrain-Dock 只修改和删除自己添加的内容，不会动你自己建立的连接或手动修改过的文件。
- 修改文件前会备份到 `~/.gbrain-dock/backups/`。
- gbrain 服务和管理页面只监听 `127.0.0.1`。
- 密钥不会被打印或写入日志。报告漏洞请见 [SECURITY.md](SECURITY.md)。

## 文档

- [LLM 提供方](docs/providers.md)
- [内网与离线环境](docs/closed-networks.md)
- [使用 claude CLI](docs/claude-cli.md)
- [架构](docs/architecture.md)
- [贡献指南](CONTRIBUTING.md)（包括如何添加语言）

## 许可证

[MIT](LICENSE)。gbrain 是另一个独立项目，有其自己的许可证。
