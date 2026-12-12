# Edge Agent Bridge

Let a local agent read and operate the webpage you select in Microsoft Edge through MCP or a Windows command line.

让本机的 Agent 操作你在 Microsoft Edge 里正在看的网页。开启「共享所有网站」后，切到哪个普通网页，Agent 就能读哪个页面、点击按钮、填写输入框、选择下拉项和滚动。扩展和连接器在当前 Windows 账户内通信，可离线使用，接入时无需模型账号或 API Key。

## 让另一个 Agent 安装

把仓库地址或本地项目目录连同下面这句发给能在你 Windows 电脑上执行命令的 Agent。

> 请从这个仓库安装 Edge Agent Bridge，按 AGENTS.md 配置你自己的客户端。引导我在 Edge 开启「共享所有网站」，然后读出我当前测试页的标题和一个可见控件。

Agent 从仓库根目录运行 **Setup.cmd**。安装程序把可执行文件和扩展复制到当前用户的固定目录，再注册本机连接器。Codex 和 Claude Code 使用各自客户端的 MCP 配置及配套 Skill。其他客户端可以读取通用配置，也可以直接走命令行。所有操作均在运行 Edge 的 Windows 账户下进行。

| 使用的客户端 | 安装命令（PowerShell） |
| --- | --- |
| Codex | `.\Setup.cmd -Client Codex` |
| Claude Code | `.\Setup.cmd -Client ClaudeCode` |
| 其他本机 Agent | `.\Setup.cmd -Client Generic` |

**第一次在 Edge 中启用**。在常用的 Edge 配置里打开 `edge://extensions`，开启「开发人员模式」，点「加载解压缩的扩展」，选择 **%LOCALAPPDATA%\EdgeAgentBridge\app\extension**。这是安装后的固定目录，在文件夹选择框中可以直接粘贴。如果以前已从这份项目或这个固定目录加载扩展，更新后点原卡片上的「重新加载」，可核对版本为 **1.1.0**。

**共享所有网站**。从工具栏打开 **Edge Agent Bridge → 共享所有网站**。首次使用时，在 Edge 自己的权限提示里点「允许」。图标出现 **ON** 后，Agent 跟随当前 Edge 窗口选中的网页。换域名、切标签和新开标签都可以继续工作。切到浏览器设置、扩展管理等受保护页面时，切回普通网页即可继续。点 **结束共享** 会立即关闭连接。下次开启共享时，Edge 可以复用已授予的网站权限。

如果想让 Agent 留在一页，选择 **只共享此标签页**。你可以切去看其他标签，Agent 会留在原页。关闭该页或让该页跳到不同来源（域名、协议或端口发生变化）会结束这次单页共享。

## 接入你的 Agent

支持本机 **MCP stdio** 的其他客户端，使用安装时生成的 **%LOCALAPPDATA%\EdgeAgentBridge\mcp-config.json**，将 **edge-browser** 条目添加到该客户端的 MCP 设置。命令为 **%LOCALAPPDATA%\EdgeAgentBridge\app\EdgeAgent.exe**，参数为 **mcp**。重新加载客户端后即可发现工具。云端 Agent 需要能调用这台电脑上的本地执行器。

安装后请在新会话中使用。Claude Code 从已信任的工作目录启动后会检查 MCP 连接。新目录出现 `Not checked (folder not trusted)` 时，可在该目录启动 Claude Code，按其正常流程确认工作目录。

在仓库根目录可以检查本机安装状态，下面以 Codex 为例。诊断分别列出连接器、MCP 工具、Edge 扩展登记和当前共享状态。只有共享后成功读出页面，才算这次浏览器接入验收通过。

```powershell
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\Doctor.ps1 -Client Codex
```

共享网页后，可以对 Agent 说 **“Read the tab I shared in Edge and list its buttons.”**

| 工具 | 作用 |
| --- | --- |
| edge_status | 查看共享是否开启、正在使用的模式，以及当前网页是否可操作。可操作时返回网站和页面标题 |
| edge_read_page | 获取当前视口的文字、控件名称、编号和下拉选项 |
| edge_click | 用编号点击可见控件 |
| edge_fill | 用编号填写普通输入框、多行输入框或可编辑文本区域 |
| edge_select | 按显示的选项名称选择下拉项 |
| edge_scroll | 向上或向下滚动，也可以指定可滚动面板的编号 |

命令行也使用这六个名称和同一份参数。在任意目录打开 PowerShell，可以先检查共享状态，再读页面。

```powershell
$bridge = Join-Path $env:LOCALAPPDATA 'EdgeAgentBridge\app\EdgeAgent.exe'
& $bridge edge_status
& $bridge edge_read_page
```

有参数的调用可以将 JSON 送到标准输入，或者传入一个 JSON 字符串。下面只将示例文字填入你指定的输入框。将 **页面返回的编号** 替换为刚刚读到的 textbox 编号。

```powershell
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
@{ ref = '页面返回的编号'; value = 'Hello from my agent' } |
    ConvertTo-Json -Compress | & $bridge edge_fill --stdin
```

## 页面范围

可读取普通 HTTP/HTTPS 网页的主文档及开放的 Shadow DOM。快照包括视口内的文字和控件，返回的网址保留来源和路径。密码框、文件选择、跨框架内容和画布内的像素交互需要在浏览器中手动处理。普通输入框的现有值不会随快照列出。动态页面改变后，重新读页即可取得当前可用的控件编号。

## 项目目录与构建

| 位置 | 用途 |
| --- | --- |
| [extension](extension/) | 当前可加载的扩展源码，包括标签页共享、可见控件识别和执行操作 |
| [host](host/) | Windows 本机连接器、MCP 和 CLI 的完整 C# 源码及工具参数 |
| [Agent 安装入口](AGENTS.md) / [Skill](skills/edge-agent-bridge/SKILL.md) | 供其他 Agent 安装本项目、发现工具、读取所选网页 |

在仓库根目录运行 `.\Build.ps1`，即可用 Windows 的 .NET Framework C# 编译器从源码构建 **EdgeAgent.exe**。使用 Node.js 18 或更新版本运行 `node --test` 检查共享权限。在装有 Edge 的 Windows 电脑上，测试还会用单独的浏览器配置检查可见控件。扩展 ID 为 `dddaafjdioolfkkeokjapcnkaffllmac`。

本项目采用 [MIT 许可证](LICENSE)。
