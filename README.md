<img src="extension/icons/128.png" alt="" width="72" height="72">

# Edge Agent Bridge

[English](README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md)

Connect a local agent to the webpage you select in Microsoft Edge on Windows. The agent can read visible text, click a button, fill a field, choose an option or scroll a panel. You start and stop sharing in the Edge toolbar. The bridge runs locally and works offline with a local agent.

## Ask your agent to install it

Copy this request into an agent that can run commands on the Windows computer where you use Edge.

> Install Edge Agent Bridge from https://github.com/weiye-Lee/edge-agent-bridge and follow AGENTS.md to connect your client. Help me enable “Share all websites” in Edge. Once I select a test page, read its title and name one visible control.

## Install on Windows

Clone or download this repository and open PowerShell in its folder. Run the command for your client under the Windows account that runs Edge.

| Client | Command |
| --- | --- |
| Codex | `.\Setup.cmd -Client Codex` |
| Claude Code | `.\Setup.cmd -Client ClaudeCode` |
| DSH or another local agent | `.\Setup.cmd -Client Generic` |

1. In your usual Edge profile, open `edge://extensions`, enable **Developer mode**, choose **Load unpacked** and paste `%LOCALAPPDATA%\EdgeAgentBridge\app\extension`. This is the installed copy. For upgrades, rerun setup and choose **Reload** on the existing extension card. This release is **1.2.0**.
2. Open an ordinary website. From the Edge Agent Bridge toolbar menu, choose **Share all websites** and accept Edge’s first website permission prompt. The **ON** badge means sharing is active. The agent follows the selected tab when you switch sites. To pause access immediately, choose **Stop sharing**.
3. Open a new agent session and ask it to read your test page. If you prefer to keep the agent on one tab while you switch to another, choose **Share only this tab**. Closing that tab or navigating it to a different origin ends single-tab sharing.

## Connect a client

Setup configures the MCP server and installs a skill for Codex or Claude Code. For another client with local MCP stdio support, copy the `edge-browser` entry from `%LOCALAPPDATA%\EdgeAgentBridge\mcp-config.json` into its MCP settings. It runs `%LOCALAPPDATA%\EdgeAgentBridge\app\EdgeAgent.exe` with the argument `mcp`. For a shell-capable client, including DSH, the same executable works directly. A cloud-hosted agent needs a local runner on this Windows machine. Start Claude Code in a trusted working folder for its MCP check.

| Tool | What it does |
| --- | --- |
| `edge_status` | Reports sharing mode and whether the selected page is available |
| `edge_read_page` | Lists visible text, controls, option labels and control references |
| `edge_click` | Clicks the visible control with the supplied reference |
| `edge_fill` | Replaces the contents of an ordinary editable field |
| `edge_select` | Chooses a list option by its displayed label |
| `edge_scroll` | Scrolls the viewport or a referenced panel up or down |

In PowerShell you can inspect the shared page and use a reference from its latest snapshot. For text containing quotes or other languages, send JSON through standard input.

```powershell
$bridge = Join-Path $env:LOCALAPPDATA 'EdgeAgentBridge\app\EdgeAgent.exe'
& $bridge edge_status
& $bridge edge_read_page
$OutputEncoding = [Text.UTF8Encoding]::new($false)
@{ ref = '<textbox ref>'; value = 'Hello from my agent' } |
    ConvertTo-Json -Compress | & $bridge edge_fill --stdin
```

For an installation check, run the following command from the repository and substitute your client name. A successful page read confirms the connection to the browser. Diagnostics alone can also verify the installation when sharing is off.

```powershell
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\Doctor.ps1 -Client Codex
```

## Languages and page access

The extension follows the Edge display language. English, Simplified Chinese and Traditional Chinese are included. The installer, command-line messages and MCP tool descriptions follow the Windows display language. Set `$env:EDGE_AGENT_LANGUAGE = 'zh-TW'` to override them for the current shell and its child processes. Other supported values include `en` and `zh-CN`. Tool names, parameters and JSON fields are the same in every language.

The bridge reads the main document and open shadow roots on HTTP and HTTPS pages. Snapshots include visible content and omit existing input values. Returned page URLs include the origin and path. Handle password fields, file pickers, frame contents, and pixel-based canvas interactions in Edge. Browser settings and other protected pages require direct interaction. Read the page again after navigation or layout changes to refresh control references.

## Source and license

The [extension](extension/) contains the Edge interface and page controls. The [Windows connector](host/) implements native messaging, MCP and the CLI. Agents can use the [installation instructions](AGENTS.md) and the [skill](skills/edge-agent-bridge/SKILL.md).

Run `.\Build.ps1` to build `EdgeAgent.exe` with the Windows .NET Framework C# compiler. Run `node --test` with Node.js 18 or newer. The viewport test uses an isolated Edge profile on Windows. The extension ID is `dddaafjdioolfkkeokjapcnkaffllmac`.

Released under the [MIT license](LICENSE).
