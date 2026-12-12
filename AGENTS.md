# Installing and using Edge Agent Bridge

When a user asks you to install Edge Agent Bridge, use the checkout or repository URL they supplied. Run setup in the Windows account that runs their Edge. Use `.\Setup.cmd -Client Codex` for Codex, `.\Setup.cmd -Client ClaudeCode` for Claude Code, or `.\Setup.cmd -Client Generic` for another local client. `Auto` is available when the caller is unknown.

Run `powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\Doctor.ps1 -Client Codex` (substitute the selected client) from the checkout. Report which parts are ready. For the first Edge load, give the user the permanent extension directory printed by setup. They select **Load unpacked** in their chosen Edge profile. For an existing entry loaded from this checkout or the permanent folder, reload its card after updating. Install the generic `edge-browser` entry in another client's local MCP settings when that client supports stdio. An agent with a local shell can also call the installed executable directly.

In the toolbar choose **共享所有网站** (Share all websites). The user accepts Edge's website permission on first use. The bridge follows the foreground Edge tab across HTTP and HTTPS sites for this sharing session. The toolbar also offers **只共享此标签页** (Share only this tab) and **结束共享** (Stop sharing). When Edge needs the user's click, identify the exact prompt. In Claude Code, open a trusted working directory to run its own MCP health check.

A successful page read proves that the selected tab can be used. After the user enables sharing and selects a test page, call `edge_status` and `edge_read_page`. A successful MCP tool list proves tool discovery. The same six CLI tools are available from `%LOCALAPPDATA%\EdgeAgentBridge\app\EdgeAgent.exe`. An extension loaded from the permanent install directory survives removal of the checkout.

For browser operations read the [skill](skills/edge-agent-bridge/SKILL.md). The Edge extension is in [extension](extension/), and the Windows connector, MCP server and CLI are in [host](host/). Build and test commands are in the [README](README.md).
