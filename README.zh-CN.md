<img src="extension/icons/128.png" alt="" width="72" height="72">

# Edge Agent Bridge

[English](README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md)

让本机 Agent 操作你在 Windows 版 Microsoft Edge 中选择的网页。它能读出可见文字、点击按钮、填写输入框、选择下拉项和滚动面板。你可以随时从 Edge 工具栏开始或结束共享。连接器在本机运行，搭配本地 Agent 可离线使用。

## 让 Agent 帮你安装

把下面这句话发给能在你这台 Windows 电脑上执行命令的 Agent。

> 请从 https://github.com/weiye-Lee/edge-agent-bridge 安装 Edge Agent Bridge，按 AGENTS.md 接好你自己的客户端。引导我在 Edge 开启「共享所有网站」。等我选好测试页后，读出页面标题和一个可见控件。

## 在 Windows 上安装

克隆或下载仓库，在仓库目录打开 PowerShell。用平时运行 Edge 的 Windows 账户执行相应命令。

| 客户端 | 安装命令 |
| --- | --- |
| Codex | `.\Setup.cmd -Client Codex` |
| Claude Code | `.\Setup.cmd -Client ClaudeCode` |
| DSH 或其他本机 Agent | `.\Setup.cmd -Client Generic` |

1. 在常用的 Edge 配置中打开 `edge://extensions`，开启「开发人员模式」，点击「加载解压缩的扩展」，粘贴固定安装目录 `%LOCALAPPDATA%\EdgeAgentBridge\app\extension`。升级时重新运行安装程序，再点原扩展卡片上的「重新加载」。本版为 **1.2.0**。
2. 打开一个普通网站，点击工具栏里的 **Edge Agent Bridge → 共享所有网站**，首次使用时在 Edge 的权限提示中点「允许」。看到 **ON** 后，你切到哪个网页，Agent 就跟到哪个网页。点「结束共享」会立即断开。
3. 打开新的 Agent 会话，让它读你选好的测试页。如果想让它留在一页，选择「只共享此标签页」，你仍可查看其他标签。关闭共享页或让它跳转到不同来源，会结束这次单页共享。

## 接入自己的客户端

安装程序会为 Codex 或 Claude Code 配置 MCP 并安装 Skill。其他支持本机 MCP stdio 的客户端，将 `%LOCALAPPDATA%\EdgeAgentBridge\mcp-config.json` 中的 `edge-browser` 条目复制到其 MCP 设置即可。启动命令是 `%LOCALAPPDATA%\EdgeAgentBridge\app\EdgeAgent.exe`，参数为 `mcp`。DSH 等能执行本机命令的 Agent 也可直接使用这个程序。云端 Agent 需要能调用这台 Windows 电脑上的执行器。使用 Claude Code 时，从已信任的工作目录启动，客户端就能检查 MCP 连接。

| 工具 | 能做什么 |
| --- | --- |
| `edge_status` | 查看共享模式和当前页是否可操作 |
| `edge_read_page` | 读出可见文字、控件、选项和操作所用的编号 |
| `edge_click` | 按编号点击可见控件 |
| `edge_fill` | 替换普通输入框或可编辑文本区域中的内容 |
| `edge_select` | 按显示名称选择下拉选项 |
| `edge_scroll` | 上下滚动网页或指定面板 |

在 PowerShell 里可以先读页，再用最新读出的输入框编号填写文字。含中文或引号的文字可以通过标准输入传给命令。

```powershell
$bridge = Join-Path $env:LOCALAPPDATA 'EdgeAgentBridge\app\EdgeAgent.exe'
& $bridge edge_status
& $bridge edge_read_page
$OutputEncoding = [Text.UTF8Encoding]::new($false)
@{ ref = '<刚读到的输入框编号>'; value = '你好，Edge' } |
    ConvertTo-Json -Compress | & $bridge edge_fill --stdin
```

从仓库目录运行下面的命令可检查安装情况，把 `Codex` 换成所用客户端。诊断会检查连接器、MCP 工具、扩展登记和共享状态。共享后能读出测试页，说明 Agent 已经连到浏览器。

```powershell
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\Doctor.ps1 -Client Codex
```

## 语言和可操作范围

扩展跟随 Edge 显示语言，提供英文、简体中文和繁体中文。安装提示、命令行消息和 MCP 工具说明跟随 Windows 显示语言。在 PowerShell 设置 `$env:EDGE_AGENT_LANGUAGE = 'zh-CN'` 可指定当前终端及子进程的语言，也支持 `en` 和 `zh-TW`。各语言使用相同的工具名、参数和 JSON 字段。

可读取普通 HTTP/HTTPS 网页的主文档和开放的 Shadow DOM。快照返回视口内可见内容，省略输入框现有值，网址保留来源和路径。密码框、文件选择器、框架内的内容、画布像素操作和浏览器设置页需要在 Edge 中手动处理。页面跳转或布局变化后，请重新读页以更新控件编号。

## 源码和许可证

[扩展目录](extension/) 包含 Edge 界面和网页操作，[Windows 连接器](host/) 包含本机通信、MCP 和 CLI 实现。其他 Agent 可以直接读取[安装指引](AGENTS.md)和 [Skill](skills/edge-agent-bridge/SKILL.md)。

运行 `.\Build.ps1` 可使用 Windows 的 .NET Framework C# 编译器构建 `EdgeAgent.exe`。使用 Node.js 18 或更新版本运行 `node --test`。在装有 Edge 的 Windows 电脑上，视口测试使用独立配置。扩展 ID 为 `dddaafjdioolfkkeokjapcnkaffllmac`。

本项目采用 [MIT 许可证](LICENSE)。
