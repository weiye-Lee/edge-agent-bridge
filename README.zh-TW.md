<img src="extension/icons/128.png" alt="" width="72" height="72">

# Edge Agent Bridge

[English](README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md)

讓本機 Agent 操作你在 Windows 版 Microsoft Edge 中選取的網頁。它能讀取可見文字、點選按鈕、填寫欄位、選擇下拉選項，以及捲動頁面或面板。你可以隨時從 Edge 工具列開始或停止共用。連接器在本機執行，搭配本機 Agent 即可離線使用。

## 請 Agent 幫你安裝

將下列指示貼給能在這台 Windows 電腦上執行命令的 Agent。

> 請從 https://github.com/weiye-Lee/edge-agent-bridge 安裝 Edge Agent Bridge，依照 AGENTS.md 設定你的用戶端。引導我在 Edge 開啟「共用所有網站」。等我選好測試網頁後，讀出網頁標題和一個可見的控制項。

## 在 Windows 上安裝

複製或下載此存放庫，在專案資料夾中開啟 PowerShell。以平常執行 Edge 的 Windows 帳戶執行對應指令。

| 用戶端 | 安裝指令 |
| --- | --- |
| Codex | `.\Setup.cmd -Client Codex` |
| Claude Code | `.\Setup.cmd -Client ClaudeCode` |
| DSH 或其他本機 Agent | `.\Setup.cmd -Client Generic` |

1. 在常用的 Edge 設定檔中開啟 `edge://extensions`，開啟「開發人員模式」，選擇載入解壓縮的擴充功能，貼上固定安裝資料夾 `%LOCALAPPDATA%\EdgeAgentBridge\app\extension`。升級時請重新執行安裝程式，再從原本的擴充功能卡片按「重新載入」。本版為 **1.2.0**。
2. 開啟一般網站，從工具列選擇 **Edge Agent Bridge → 共用所有網站**，首次使用時在 Edge 的權限提示中選擇「允許」。看到 **ON** 後，Agent 會跟著你切換網站和索引標籤。選擇「停止共用」即可立即中斷連線。
3. 開啟新的 Agent 工作階段，請它讀取所選的測試網頁。若希望 Agent 留在同一頁，請選擇「只共用這個索引標籤」，你仍可瀏覽其他標籤。關閉共用頁或前往不同來源的網頁，會結束這次單頁共用。

## 連接自己的用戶端

安裝程式會為 Codex 或 Claude Code 設定 MCP 並安裝 Skill。其他支援本機 MCP stdio 的用戶端，請將 `%LOCALAPPDATA%\EdgeAgentBridge\mcp-config.json` 的 `edge-browser` 項目複製到用戶端的 MCP 設定。啟動程式為 `%LOCALAPPDATA%\EdgeAgentBridge\app\EdgeAgent.exe`，引數為 `mcp`。DSH 等能執行本機命令的 Agent 也可以直接呼叫這個程式。雲端 Agent 需要能呼叫這台 Windows 電腦上的執行器。使用 Claude Code 時，請從信任的工作資料夾啟動，讓用戶端檢查 MCP 連線。

| 工具 | 功能 |
| --- | --- |
| `edge_status` | 查看共用模式與目前網頁是否可操作 |
| `edge_read_page` | 取得可見文字、控制項、選項，以及操作所需的參照編號 |
| `edge_click` | 依編號點選可見的控制項 |
| `edge_fill` | 替換一般輸入欄位或可編輯文字區域的內容 |
| `edge_select` | 依顯示名稱選取下拉選項 |
| `edge_scroll` | 上下捲動網頁或指定的面板 |

在 PowerShell 中可以先讀取網頁，再使用剛取得的輸入欄位編號填入文字。含中文或引號的文字可透過標準輸入傳送。

```powershell
$bridge = Join-Path $env:LOCALAPPDATA 'EdgeAgentBridge\app\EdgeAgent.exe'
& $bridge edge_status
& $bridge edge_read_page
$OutputEncoding = [Text.UTF8Encoding]::new($false)
@{ ref = '<剛取得的欄位編號>'; value = '你好，Edge' } |
    ConvertTo-Json -Compress | & $bridge edge_fill --stdin
```

在專案資料夾中執行下列指令可檢查安裝狀態，請將 `Codex` 換成使用的用戶端。診斷會檢查連接器、MCP 工具、擴充功能登錄及共用狀態。共用後能讀出測試網頁，表示 Agent 已經連上瀏覽器。

```powershell
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\Doctor.ps1 -Client Codex
```

## 語言與網頁存取範圍

擴充功能依 Edge 的顯示語言提供英文、簡體中文和繁體中文。安裝提示、命令列訊息與 MCP 工具說明則依 Windows 的顯示語言顯示。在 PowerShell 設定 `$env:EDGE_AGENT_LANGUAGE = 'zh-TW'` 可指定目前終端機及子程序的語言，也支援 `en` 和 `zh-CN`。所有語言使用相同的工具名稱、引數及 JSON 欄位。

可讀取一般 HTTP/HTTPS 網頁的主文件以及開放的 Shadow DOM。快照提供可視範圍內的內容，省略輸入欄位現有的值，網址會保留來源和路徑。密碼欄位、檔案選擇器、框架內容、畫布像素操作與瀏覽器設定頁，請在 Edge 中手動操作。頁面跳轉或版面變更後，請再次讀取網頁以取得最新的控制項編號。

## 原始碼與授權

[擴充功能資料夾](extension/) 包含 Edge 介面與網頁操作，[Windows 連接器](host/) 包含本機通訊、MCP 和 CLI 的實作。其他 Agent 可以讀取[安裝指引](AGENTS.md)與 [Skill](skills/edge-agent-bridge/SKILL.md)。

執行 `.\Build.ps1` 即可使用 Windows 的 .NET Framework C# 編譯器建置 `EdgeAgent.exe`。使用 Node.js 18 或更新版本執行 `node --test`。在已安裝 Edge 的 Windows 電腦上，可視範圍測試會使用獨立的設定檔。擴充功能 ID 為 `dddaafjdioolfkkeokjapcnkaffllmac`。

本專案依 [MIT 授權條款](LICENSE)釋出。
