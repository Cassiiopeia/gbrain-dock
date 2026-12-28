<div align="center">

<img src="assets/ui/logo.svg" width="80" height="80" alt="">

# GBrain-Dock

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/dashboard-dark.png">
  <img src="docs/images/dashboard-zh-CN.png" alt="状态面板：健康检查、gbrain 服务器、Ollama、嵌入模型和 LLM" width="100%">
</picture>

**让你的 AI 编程工具共享同一份记忆。** GBrain-Dock 一键把 [gbrain](https://github.com/garrytan/gbrain) 装到你的电脑上、保持运行、连接你的工具并保存会话（连接 AI 模型后还会生成摘要），封闭网络中同样可用。

适合想让本机上的 AI 编程工具记住同一批笔记和对话、又不想手动搭建知识服务器的人。

[English](README.md) | [한국어](README.ko.md) | 简体中文

**网站与文档：https://cassiiopeia.github.io/gbrain-dock/**

[![CI](https://github.com/Cassiiopeia/gbrain-dock/actions/workflows/ci.yml/badge.svg)](https://github.com/Cassiiopeia/gbrain-dock/actions/workflows/ci.yml) [![Release](https://img.shields.io/github/v/release/Cassiiopeia/gbrain-dock?sort=semver)](https://github.com/Cassiiopeia/gbrain-dock/releases/latest) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

</div>



## 开始使用

| 我想要…… | 这样做 |
|---|---|
| 在自己的电脑上单独使用 | 按下面步骤安装，然后选择**在这台电脑上单独使用** |
| 加入团队知识库 | 安装后选择**加入团队知识库**，打开管理员发来的邀请文件 |
| 邀请团队成员 | 在你管理的团队 brain 上使用 **Brain → 邀请组员** |
| 什么都不改，先看看 | 在本仓库的 clone 中执行 `bun install`，然后运行 `bun src/ui/server.ts --mock`（GBrain-Dock 已在运行时加 `--port 3199`） |

### Windows 10/11（x64）

1. 从[最新发布](https://github.com/Cassiiopeia/gbrain-dock/releases/latest)下载 `gbrain-dock.exe`。
2. 双击运行。它会把自己复制到 `%LOCALAPPDATA%\gbrain-dock\` 并打开设置页面。
3. 选择 LLM 提供方，点击**测试连接**，然后**保存**。

由于 exe 未做代码签名，SmartScreen 可能会警告：选择**更多信息 → 仍要运行**。可以用同一发布中的 `gbrain-dock.exe.sha256` 校验下载。

确认构建来源：发布文件带有 GitHub 构建证明（attestation）。用 [GitHub CLI](https://cli.github.com/) 运行 `gh attestation verify gbrain-dock.exe --repo Cassiiopeia/gbrain-dock`（dmg 和 `latest.json` 同样适用），即可确认该文件由本仓库的发布工作流构建。

### macOS 12+（Apple Silicon 或 Intel）

1. 从[最新发布](https://github.com/Cassiiopeia/gbrain-dock/releases/latest)下载 `GBrain-Dock-<版本>-macos-arm64.dmg`（Apple Silicon）或 `-macos-x64.dmg`（Intel）。
2. 打开 dmg，把 **GBrain-Dock** 拖到**应用程序**。
3. 启动后，设置页面会在默认浏览器中打开。
4. 找不到 Ollama 时会自动安装；位于 `/Applications`、Homebrew 或已在运行的 Ollama 会直接使用。

#### macOS：首次启动（Gatekeeper）

发布版 dmg 使用 Developer ID 证书签名并经 Apple 公证，首次启动无需任何额外操作。公证上线之前发布的版本，以及 fork 自行构建的版本，只有 ad-hoc 签名，macOS 会提示"无法验证开发者"而阻止首次启动。此时请任选其一执行一次：

- 在访达中**右键点击 GBrain-Dock → 打开**，再在对话框中点**打开**；
- **系统设置 → 隐私与安全性 → 仍要打开**；
- 或在终端执行：

  ```sh
  xattr -dr com.apple.quarantine /Applications/GBrain-Dock.app
  ```

## 首次运行

简短的引导会先介绍知识库，询问使用方式，然后逐步完成设置，已经完成的步骤会直接确认。

<p><img src="docs/images/first-run.gif" alt="首次运行引导：知识库说明与使用方式选择" width="80%"></p>

目前还不能用本应用把电脑设为团队知识库：团队知识库是由某人运行的 gbrain HTTP 服务器。

## 它做什么

首次启动时会询问使用哪个 LLM，然后自动完成以下步骤（5–10 分钟，大部分是下载）。已完成的步骤会跳过。

| 步骤 | 内容 |
|---|---|
| 检查与端口 | 找出缺少的组件；若 3131/3132 被占用则换到空闲端口 |
| bun、gbrain | 下载运行时并安装 gbrain（如已设置则走 npm 镜像） |
| Brain | 创建 brain，并让 gbrain 使用所选 LLM |
| Ollama、嵌入模型 | 安装用于搜索的本地嵌入模型（约 2.3 GB） |
| 服务 | 在 `127.0.0.1` 启动 gbrain 服务 |
| AI 工具 | 只连接您勾选的 Claude Code、Codex、Antigravity、Cursor、omp、pi 配置 |
| 文档目录 | 创建 `~/gbrain` 并索引放入的文档 |
| 开机启动 | 登录时启动（Windows Run 键、macOS LaunchAgent） |

之后每 5 分钟检查一次并修复停止的组件。首次设置完成后请重启一次 AI 工具。

## 为什么不手动安装？

可以手动安装：gbrain 是普通的 npm 包。GBrain-Dock 负责其中容易出错、又需要长期维护的部分。

| 手动 | 使用 GBrain-Dock |
|---|---|
| 安装运行时和 gbrain、创建 brain、启动服务，并在重启或崩溃后保持运行 | 下载一个文件；执行上述步骤，之后每 5 分钟检查并修复停止的组件 |
| 安装 Ollama、拉取嵌入模型、让 gbrain 指向它 | 包含在设置流程中，并提供适用于受限网络的代理、CA 和下载镜像设置 |
| 为每个 AI 工具编辑 MCP 配置，并记住改了什么 | 先预览，只在带标记的块内编辑，有备份和回执，可一键断开 |
| 把 API 密钥放在明文配置文件或 shell 配置中 | 用 Windows DPAPI 或 macOS 钥匙串保存，界面中遮蔽，从不写入日志 |

## 适合我吗？

它让一台电脑上的多个 AI 工具共享本地记忆，需要时还能同时搜索团队知识库。如果符合下列情况，它可能不适合你：

- 需要用本应用安装并运行团队知识库：目前可以加入，但还不能创建（[#63](https://github.com/Cassiiopeia/gbrain-dock/issues/63)）；
- 使用 Linux：没有 Linux 构建（[#13](https://github.com/Cassiiopeia/gbrain-dock/issues/13)）；
- 要求现在就使用已签名的 Windows 二进制：exe 没有代码签名（[#12](https://github.com/Cassiiopeia/gbrain-dock/issues/12)）；macOS 应用已签名并经公证。

## 功能

| 页面 | 内容 |
|---|---|
| **记忆** | 按语义或精确词语搜索 brain 中的内容，可选择结果数量，打开并删除页面。 |
| **文档目录** | 按计划索引目录。**查找推荐目录**会扫描电脑中的文档目录并自动归类，只查看目录路径、数量和文件名，不读取文件内容。 |
| **会话** | 保存 AI 工具的对话，连接 AI 模型后在后台生成摘要（可并行，支持备用模型）。失败的摘要会连同原因列出，旧的原始会话会被清理。 |
| **导入过往对话** | 把以前的 omp、pi、Claude Code、Codex、Antigravity CLI 会话导入 brain 作为页面。 没有文件大小限制；超过 200 万个字符的单行会被跳过。 |
| **Brain** | 连接一个或多个团队 brain（gbrain HTTP 服务器），与自己的 brain 一起搜索；若你是管理员，可按人员和项目签发、修改、吊销密钥。团队 brain 只做查询，摘要和索引仍在本机进行。 |
| **AI 工具** | 找出电脑上的 Claude Code、Codex、Antigravity、Cursor、omp、pi 配置，先预览再连接，也可再断开。 |
| **更新** | 在 Windows 上 GBrain-Dock 从 GitHub Releases 自动更新（自动或手动，可回滚），macOS 上已签名的应用也会自行替换（否则请下载新的 dmg）；gbrain 更新前会备份，失败则回滚。 |
| **日志、托盘** | 合并的日志视图，可遮盖密钥后导出；托盘图标提供状态、打开、反馈和退出。 |
| **反馈** | 打开已填好系统信息和截图的 GitHub issue。 |
| **卸载** | **设置 → 全部删除**（或 Windows **设置 → 应用**）：先显示计划，只删除 GBrain-Dock 创建的内容，删除前先备份，结束后检查是否有残留。 |

## 选择 LLM

### 无需密钥即可开始

首次设置不会询问模型或密钥。gbrain 的关键词和图谱搜索无需模型即可使用，思考由你自己的 Claude Code、Codex、omp 或 pi 通过 MCP 连接完成。模型只用于 GBrain-Dock 自己运行的后台功能（工作摘要、自动提取事实），在你于下方选择提供方之前保持关闭；因没有模型而不可用的页面会说明原因，并链接到此设置。

### AI 工具

设置会查找每个工具（默认文件夹、所有 `~/.claude-*` / `~/.codex-*` / `~/.gemini-*` 配置文件夹，以及 `CLAUDE_CONFIG_DIR` / `CODEX_HOME`），为找到的工具逐个打勾列出，一次确认即可全部连接。未安装的工具显示为"未安装"，而不是错误。重复连接不会改变任何内容；断开时会还原 gbrain-dock 写入的文件，保留你自己的 MCP 条目和注释，只有当文件由 gbrain-dock 创建且其中没有其他内容时才会删除。

| 工具 | MCP 连接 | 回忆与记录 | 说明 |
|---|---|---|---|
| Claude Code | `~/.claude.json` 中的 `mcpServers.gbrain` | 记忆优先指引；对话由 GBrain-Dock 从会话文件保存 | `claude mcp list` 显示为 Connected |
| Codex | `config.toml` 中带标记的块 | 记忆优先指引；对话由 GBrain-Dock 从会话文件保存 | 提问前需要先执行 `codex login` |
| omp | 配置文件夹中的 `mcp.json` | 回忆扩展和说明块 | `PATH` 中需要有 `bun`（macOS、Linux）：设置会显示要添加的那一行。只有在 AI 工具页面中选择添加时才会修改 shell 配置（macOS，可撤销） |
| pi | 配置文件夹中的 `mcp.json` | 回忆扩展和说明块 | 没有 `pi mcp add` 的 pi 版本没有 MCP 客户端：只有回忆扩展可用 |
| Antigravity | `~/.gemini/config/mcp_config.json` 中的 `mcpServers.gbrain` | 在 `GEMINI.md` 中加入先查记忆的说明；对话不会自动保存 | 尚未在实际安装上验证 |
| Cursor | `~/.cursor/mcp.json` 中的 `mcpServers.gbrain` | 仅 MCP；没有全局规则文件 | 项目规则请在项目中运行 `gbrain setup cursor` |

**保存对话**在首次设置的最后开启（更新后的用户在仪表板开启）。开启后，对话停下几分钟内保存；Cursor 和 Antigravity 的对话不会自动保存（以前的 Antigravity CLI 对话可以导入）。

`bun scripts/e2e-tools.ts --brain` 会在临时目录中重复这项检查，不会触及你真实的配置文件夹。

### 提供方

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

### 自建模型网关示例

大多数内部网关（vLLM、LiteLLM、Azure OpenAI 代理等）都兼容 OpenAI API。选择**自定义 OpenAI 兼容端点**并填写：

| 字段 | 示例 |
|---|---|
| Base URL | `https://llm.example.internal/v1` |
| 模型 | `my-gateway/model-a` |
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
- **更新**：在**设置**中开启后自动更新；手动执行 `gbrain-dock update --apply`（Windows）。macOS 请在更新页面点击**立即更新**；0.35.x 及更早版本需要手动下载一次新的 dmg。
- **反馈**：标题栏或托盘菜单中的**发送反馈**会打开已填好内容的 GitHub issue。
- **关闭开机启动**：在**设置**或托盘菜单中关闭。

### 命令行

同一个可执行文件也是 CLI。Windows 为 `%LOCALAPPDATA%\gbrain-dock\gbrain-dock.exe`，macOS 为 `/Applications/GBrain-Dock.app/Contents/MacOS/gbrain-dock`。

> Windows 上的 exe 是窗口程序，没有自己的控制台：它会向启动它的终端输出，但 cmd 和 PowerShell 不会等待它，直接运行也不会设置 `%ERRORLEVEL%`。在脚本中请用管道接收（`gbrain-dock doctor | Out-String`），或使用 `start /wait` / `Start-Process -Wait`。

> 无需手动编辑 `config.json` 或亲自输入这些命令：在设置界面中修改，或让 AI 代理代为执行。这些命令是给代理和脚本用的。密钥和令牌请在界面中输入，不要发在对话里。

```sh
gbrain-dock doctor                         # 全面检查，每个失败项都会给出下一步命令
gbrain-dock config                         # 查看 config.json
gbrain-dock config --set network.proxy=http://proxy.example.internal:8080 --apply
gbrain-dock secret set api-key --stdin --apply   # 密钥只从标准输入读取
gbrain-dock update --apply                 # 安装最新发布（Windows）
gbrain-dock harness remove --apply         # 断开 AI 工具（只移除 GBrain-Dock 添加的内容）
gbrain-dock harness replace --harness claude-code --profile <文件夹> --apply   # 把工具自己的 gbrain 条目替换为 GBrain-Dock 的（先备份文件）
gbrain-dock harness restore --harness claude-code --profile <文件夹> --apply   # 从备份恢复该条目
gbrain-dock help
```

日志位于 `~/.gbrain-dock/logs/`，也可在**日志**页面查看。

## 故障排查

| 现象 | 解决 |
|---|---|
| `unable to get local issuer certificate`、`SELF_SIGNED_CERT_IN_CHAIN` | 网络在检查 TLS。在**设置 → 网络**中设置该网络的 CA，或 `gbrain-dock config --set paths.caFile=/path/ca.pem --apply` |
| 某个设置步骤失败 | 点**重试**（从该步骤继续）或**手动步骤** |
| "端口被占用" | `gbrain-dock config --set port=<空闲端口> --apply` |
| AI 工具看不到 brain | 完全退出该工具后重新启动 |
| Ollama 或嵌入模型下载失败 | 在**设置 → 网络**中设置 Ollama 镜像，或自行安装 Ollama 并设置 `paths.ollama` |
| 这台电脑上为其他程序设置了 `DATABASE_URL` | 在没有该变量的情况下启动应用 |
| 其他 | 运行 `gbrain-dock doctor`，查看 `~/.gbrain-dock/logs/` |

## 卸载

使用应用内的 **设置 → 全部删除**（macOS 和 Windows），或 `gbrain-dock uninstall --apply`。Windows 上 **设置 → 应用 → 已安装的应用 → GBrain-Dock → 卸载** 也会给出同样的选项。它会先显示计划：将删除什么、保留什么及原因、备份放在哪里。

| 选择 | 删除内容 |
|---|---|
| 不选额外项（默认） | 程序、开机启动、托盘和开始菜单项，以及 GBrain-Dock 添加的 AI 工具连接。设置、brain 和 Ollama 保留，重装后可继续使用 |
| 设置和 API 密钥 | `~/.gbrain-dock/`（不含 `backups` 文件夹）（`--remove-data`） |
| 备份 | `~/.gbrain-dock/backups/`，gbrain 更新前的 brain 和 AI 工具原始文件，无法恢复（`--remove-backups`） |
| Brain | `~/.gbrain/`，已保存的页面和记忆，无法恢复（`--remove-brain`） |
| Ollama 和模型 | GBrain-Dock 安装的 Ollama 及其模型文件夹；`~/.ollama` 中的其余内容（密钥）保留（`--remove-ollama`） |

- 只删除 GBrain-Dock 创建的内容。你原有的 gbrain、Ollama、文档文件夹和 AI 工具条目即使勾选了上面的选项也会保留，计划中会逐项说明原因。
- 删除数据之前，会先复制一份到 `~/gbrain-dock-uninstall-backup-<时间>/`。磁盘空间不足时不会删除任何内容，并告知缺少多少空间。
- 结束后会检查残留（文件、登录项、运行中的进程），并列出无法删除的部分。
- 不带 `--apply` 运行 `gbrain-dock uninstall` 只显示计划。

**macOS：不要只把应用拖进废纸篓。** 之后不会再有任何程序运行，登录项和 AI 工具连接会残留。请先使用 **设置 → 全部删除**，再把应用拖进废纸篓。如果已经拖进去了，运行下面这一行：

```sh
curl -fsSL https://raw.githubusercontent.com/Cassiiopeia/gbrain-dock/main/scripts/uninstall-mac.sh | sh
```

它会下载最新版本并校验 sha256，显示计划后，删除前再确认一次。

## 安全

- GBrain-Dock 只修改和删除自己添加的内容，不会动你自己建立的连接或手动修改过的文件。
- 修改文件前会备份到 `~/.gbrain-dock/backups/`。
- 更新 gbrain 之前，会先把 brain 复制到 `~/.gbrain-dock/backups/`（使用 PostgreSQL 时为转储）。如果无法复制，例如磁盘已满，则不做任何更改，并在界面上说明原因。这些自动备份只保留最近两个（PostgreSQL 为三个）；您自己创建的备份不计数，也不会被删除。GBrain-Dock 自身的更新不会改动 brain。
- gbrain 服务和管理页面只监听 `127.0.0.1`。
- 密钥不会被打印或写入日志。报告漏洞请见 [SECURITY.md](SECURITY.md)。

## 文档

完整站点：**https://cassiiopeia.github.io/gbrain-dock/**

- [LLM 提供方](docs/providers.md)
- [内网与离线环境](docs/closed-networks.md)
- [自定义配置与静默安装（英文）](docs/custom-setup.md)
- [发布与更新源](docs/release.md)
- [使用 claude CLI](docs/claude-cli.md)
- [架构](docs/architecture.md)
- [第三方声明（英文）](docs/third-party-notices.md)
- [贡献指南](CONTRIBUTING.md)（包括如何添加语言）

## 许可证

[MIT](LICENSE)。

<sub>gbrain 是 garrytan 的独立项目，使用其自己的许可证。GBrain-Dock 独立开发。</sub>
