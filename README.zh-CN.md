# GBrain-Dock

**[gbrain](https://github.com/garrytan/gbrain) 的非官方桌面控制台。** 它在一台电脑上安装 gbrain、保持其运行，并把这台电脑上的 AI 编程工具连接到 gbrain。本项目与 gbrain 项目无隶属关系。

[English](README.md) | [한국어](README.ko.md) | 简体中文

**网站与文档：https://cassiiopeia.github.io/gbrain-dock/**

[![CI](https://github.com/Cassiiopeia/gbrain-dock/actions/workflows/ci.yml/badge.svg)](https://github.com/Cassiiopeia/gbrain-dock/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Cassiiopeia/gbrain-dock?sort=semver)](https://github.com/Cassiiopeia/gbrain-dock/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Platforms](https://img.shields.io/badge/platform-Windows%20x64%20%7C%20macOS%20arm64%20%7C%20macOS%20x64-lightgrey)

- **一台电脑一个 brain。** 笔记和会话只保存在本机，gbrain 服务只监听 `127.0.0.1`。
- **任意 LLM。** 以 OpenAI 为首选：粘贴密钥、从列表中选择模型、测试连接。也支持 Anthropic、Google Gemini、`claude` CLI（`claude -p`）、本机或远程 Ollama，以及自建的 OpenAI / Gemini 兼容网关。
- **可在内网使用。** 代理、自定义 CA、TLS 校验开关、npm 镜像和 Ollama 下载镜像都可以配置。
- **无需管理员权限。** 全部安装在用户目录。

> **状态：早期版本。** 受支持的平台是 Windows。macOS 版本已有，但仍处于实验阶段：暂无菜单栏图标（管理页面在浏览器中打开），Ollama 安装和原地更新仅支持 Windows。管理页面、托盘和命令行支持英文、简体中文和韩语（设置 → 语言，或 `gbrain-dock config --set language=zh-CN --apply`）。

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

## 它做什么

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

## 为什么不手动安装？

可以手动安装：gbrain 是普通的 npm 包。GBrain-Dock 负责其中容易出错、又需要长期维护的部分。

| 手动 | 使用 GBrain-Dock |
|---|---|
| 安装运行时和 gbrain、创建 brain、启动服务，并在重启或崩溃后保持运行 | 下载一个文件；执行上述步骤，之后每 5 分钟检查并修复停止的组件 |
| 安装 Ollama、拉取嵌入模型、让 gbrain 指向它 | 包含在设置流程中，并提供适用于公司网络的代理、CA 和下载镜像设置 |
| 为每个 AI 工具编辑 MCP 配置，并记住改了什么 | 先预览，只在带标记的块内编辑，有备份和回执，可一键断开 |
| 把 API 密钥放在明文配置文件或 shell 配置中 | 用 Windows DPAPI 或 macOS 钥匙串保存，界面中遮蔽，从不写入日志 |

## 适合我吗？

它面向在一台电脑上使用多个 AI 工具、希望共享本地记忆的个人。如果符合下列情况，它可能不适合你：

- 需要团队共享一个 brain：服务只监听 `127.0.0.1`；
- 使用 Linux：目前没有 Linux 构建（[#13](https://github.com/Cassiiopeia/gbrain-dock/issues/13)）；
- 要求现在就使用已签名的二进制：exe 没有代码签名，应用也未经公证（[#12](https://github.com/Cassiiopeia/gbrain-dock/issues/12)）。

## 功能

| 页面 | 内容 |
|---|---|
| **记忆** | 按语义或精确词语搜索 brain 中的内容，可选择结果数量，打开并删除页面。 |
| **文档目录** | 按计划索引目录。**查找推荐目录**会扫描电脑中的文档目录并自动归类，只查看目录路径、数量和文件名，不读取文件内容。 |
| **会话** | 保存 AI 工具的对话并在后台生成摘要（可并行，支持备用模型）。失败的摘要会连同原因列出，旧的原始会话会被清理。 |
| **导入过往对话** | 把以前的 omp、pi、Claude Code、Codex 会话导入 brain 作为页面。 |
| **Brain** | 连接一个或多个团队 brain（gbrain HTTP 服务器），与自己的 brain 一起搜索；若你是管理员，可按人员和项目签发、修改、吊销密钥。团队 brain 只做查询，摘要和索引仍在本机进行。 |
| **AI 工具** | 找出电脑上的 Claude Code、Codex、Cursor、omp、pi 配置，先预览再连接，也可再断开。 |
| **更新** | GBrain-Dock 从 GitHub Releases 自动更新（自动或手动，可回滚）；gbrain 更新前会备份，失败则回滚。 |
| **日志、托盘** | 合并的日志视图，可遮盖密钥后导出；托盘图标提供状态、打开、反馈和退出。 |
| **反馈** | 打开已填好系统信息和截图的 GitHub issue。 |
| **卸载** | 在 Windows **设置 → 应用**中：仅卸载程序（推荐），或同时删除设置、brain 和 Ollama。 |

## 快速开始

### Windows 10/11（x64）

1. 从[最新发布](https://github.com/Cassiiopeia/gbrain-dock/releases/latest)下载 `gbrain-dock.exe`。
2. 双击运行。它会把自己复制到 `%LOCALAPPDATA%\gbrain-dock\` 并打开设置页面。
3. 选择 LLM 提供方，点击**测试连接**，然后**保存**。

由于 exe 未做代码签名，SmartScreen 可能会警告：选择**更多信息 → 仍要运行**。可以用同一发布中的 `gbrain-dock.exe.sha256` 校验下载。

### macOS 12+（Apple Silicon 或 Intel，实验阶段）

macOS 版本与 Windows 版本同步开发，目前仍处于实验阶段，可能有不完善之处。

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
| 网关 | 自定义 OpenAI 兼容端点 | Base URL，通常还需密钥 | `openai:` + Base URL |
| 网关 | 自定义 Google 兼容端点 | Base URL，通常还需密钥 | `google:` + Base URL |
| 本地或共享 | Ollama | 本机或另一台电脑上运行的 Ollama | `ollama:` |

填入密钥后会从提供方获取模型列表。**测试连接**会发送一条简短提示，并显示回答、模型和耗时。各提供方说明见 [docs/providers.md](docs/providers.md)。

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
- **查找内容**：在**记忆**中按语义或精确词语搜索。
- **添加文档**：在**文档目录**中添加目录（可用**查找推荐目录**），或把文件放入 `~/gbrain`。
- **导入旧对话**：**会话 → 导入过往对话**。
- **断开某个 AI 工具**：在 **AI 工具**中关闭该配置的开关，之后不会再自动连接。
- **更新**：在**设置**中开启后自动更新；手动执行 `gbrain-dock update --apply`。
- **反馈**：标题栏或托盘菜单中的**发送反馈**会打开已填好内容的 GitHub issue。
- **关闭开机启动**：在**设置**或托盘菜单中关闭。

### 命令行

同一个可执行文件也是 CLI。Windows 为 `%LOCALAPPDATA%\gbrain-dock\gbrain-dock.exe`，macOS 为 `/Applications/GBrain-Dock.app/Contents/MacOS/gbrain-dock`。

> 无需手动编辑 `config.json` 或亲自输入这些命令：在设置界面中修改，或让 AI 代理代为执行。这些命令是给代理和脚本用的。密钥和令牌请在界面中输入，不要发在对话里。

```sh
gbrain-dock doctor                         # 全面检查，每个失败项都会给出下一步命令
gbrain-dock config                         # 查看 config.json
gbrain-dock config --set network.proxy=http://proxy.example.internal:8080 --apply
gbrain-dock secret set api-key --stdin --apply   # 密钥只从标准输入读取
gbrain-dock update --apply                 # 安装最新发布（Windows）
gbrain-dock harness remove --apply         # 断开 AI 工具（只移除 GBrain-Dock 添加的内容）
gbrain-dock help
```

日志位于 `~/.gbrain-dock/logs/`，也可在**日志**页面查看。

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

Windows：**设置 → 应用 → 已安装的应用 → GBrain-Dock → 卸载**，或 `gbrain-dock uninstall --apply`。弹出的窗口会询问还要删除什么：

| 选择 | 删除内容 |
|---|---|
| 不选额外项（推荐） | 程序、开机启动、托盘和开始菜单项。设置、brain 和 Ollama 保留，重装后可继续使用 |
| 设置和 API 密钥 | `~/.gbrain-dock/`（`--remove-data`） |
| Brain | `~/.gbrain/`，已保存的页面和记忆，无法恢复（`--remove-brain`） |
| Ollama 和模型 | GBrain-Dock 安装的 Ollama（`--remove-ollama`） |

不带 `--apply` 运行 `gbrain-dock uninstall` 只会列出将要执行的操作。macOS 上请退出应用并删除 `/Applications/GBrain-Dock.app`；先运行 `gbrain-dock harness remove --apply` 断开 AI 工具。

## 安全

- GBrain-Dock 只修改和删除自己添加的内容，不会动你自己建立的连接或手动修改过的文件。
- 修改文件前会备份到 `~/.gbrain-dock/backups/`。
- gbrain 服务和管理页面只监听 `127.0.0.1`。
- 密钥不会被打印或写入日志。报告漏洞请见 [SECURITY.md](SECURITY.md)。

## 文档

完整站点：**https://cassiiopeia.github.io/gbrain-dock/**

- [LLM 提供方](docs/providers.md)
- [内网与离线环境](docs/closed-networks.md)
- [发布与更新源](docs/release.md)
- [使用 claude CLI](docs/claude-cli.md)
- [架构](docs/architecture.md)
- [第三方声明（英文）](docs/third-party-notices.md)
- [贡献指南](CONTRIBUTING.md)（包括如何添加语言）

## 许可证

[MIT](LICENSE)。gbrain 是另一个独立项目，有其自己的许可证。
