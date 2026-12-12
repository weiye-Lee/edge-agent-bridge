#Requires -Version 5.1
[CmdletBinding()]
param([ValidateSet('Auto','Codex','ClaudeCode','Generic')][string]$Client = 'Auto')

function Get-BridgeLayout {
    $root = Join-Path $env:LOCALAPPDATA 'EdgeAgentBridge'
    $app = Join-Path $root 'app'
    [pscustomobject]@{
        Root = $root; App = $app; Exe = (Join-Path $app 'EdgeAgent.exe')
        Extension = (Join-Path $app 'extension'); Config = (Join-Path $root 'mcp-config.json')
        Id = 'dddaafjdioolfkkeokjapcnkaffllmac'; HostName = 'local.edge_agent_bridge'
    }
}

function Find-BridgeCli([string]$Name) {
    $command = Get-Command "$Name.cmd","$Name.exe","$Name.ps1" -CommandType Application,ExternalScript -ErrorAction SilentlyContinue |
        Select-Object -First 1
    if ($command) { return $command.Source }
}

function Select-BridgeClient([string]$Requested) {
    if ($Requested -ne 'Auto') { return $Requested }
    if ($env:CLAUDECODE -and $env:CLAUDECODE -notin @('0','false') -and !$env:CODEX_THREAD_ID -and
        (Find-BridgeCli 'claude')) { return 'ClaudeCode' }
    if (Find-BridgeCli 'codex') { return 'Codex' }
    if (Find-BridgeCli 'claude') { return 'ClaudeCode' }
    return 'Generic'
}

function Invoke-BridgeCli([string]$Command, [string[]]$Arguments) {
    $ErrorActionPreference = 'Continue'
    $PSNativeCommandUseErrorActionPreference = $false
    $lines = @(& $Command @Arguments 2>&1 | ForEach-Object { [string]$_ })
    $code = $LASTEXITCODE
    [pscustomobject]@{ Code = $code; Text = ($lines -join "`n") }
}

function Test-BridgePath([string]$Actual, [string]$Expected) {
    if (!$Actual -or ![IO.Path]::IsPathRooted($Actual)) { return $false }
    try { return [IO.Path]::GetFullPath($Actual) -eq [IO.Path]::GetFullPath($Expected) }
    catch { return $false }
}

function Test-BridgeEntry($Entry, $Layout) {
    return ($null -ne $Entry -and (!$Entry.type -or $Entry.type -eq 'stdio') -and
        (Test-BridgePath $Entry.command $Layout.Exe) -and @($Entry.args).Count -eq 1 -and $Entry.args[0] -ceq 'mcp')
}

function Get-BridgeHash([string]$File) {
    $hash = [Security.Cryptography.SHA256]::Create()
    $stream = [IO.File]::OpenRead($File)
    try { return [BitConverter]::ToString($hash.ComputeHash($stream)).Replace('-','') }
    finally { $stream.Dispose(); $hash.Dispose() }
}

function Test-PortableCodexEntry($Config, [string]$SourceExe) {
    if (!$SourceExe -or ![IO.File]::Exists($SourceExe) -or !$Config.enabled) { return $false }
    $transport = $Config.transport
    $exe = $transport.command
    if (!$exe -or ![IO.Path]::IsPathRooted($exe) -or [IO.Path]::GetFileName($exe) -ne 'EdgeAgent.exe' -or
        ![IO.File]::Exists($exe) -or !(Test-BridgeEntry $transport @{ Exe = $exe })) { return $false }
    foreach ($p in $Config.psobject.Properties) {
        if ($p.Name -notin @('name','enabled','transport') -and $null -ne $p.Value) { return $false }
    }
    foreach ($p in $transport.psobject.Properties) {
        if ($p.Name -in @('command','type','args') -or $null -eq $p.Value) { continue }
        if ($p.Name -eq 'env_vars' -and @($p.Value).Count -eq 0) { continue }
        if ($p.Name -eq 'env' -and @($p.Value.psobject.Properties.Name).Count -eq 0) { continue }
        return $false
    }
    return (Get-BridgeHash $exe) -eq (Get-BridgeHash $SourceExe)
}

function Get-BridgeSkillPath([string]$Target) {
    if ($Target -eq 'Generic') { return }
    $base = Join-Path $env:USERPROFILE '.agents'
    if ($Target -eq 'ClaudeCode') {
        $base = $env:CLAUDE_CONFIG_DIR
        if (!$base) { $base = Join-Path $env:USERPROFILE '.claude' }
    }
    return Join-Path $base 'skills\edge-agent-bridge\SKILL.md'
}

function Get-BridgeClientState([string]$Target, $Layout, [string]$SourceExe) {
    try {
        if ($Target -eq 'Generic') {
            if (!(Test-Path -LiteralPath $Layout.Config -PathType Leaf)) { return 'missing' }
            $json = [IO.File]::ReadAllText($Layout.Config) | ConvertFrom-Json -ErrorAction Stop
            if (Test-BridgeEntry $json.mcpServers.'edge-browser' $Layout) { return 'configured' }
            return 'different_entry'
        }
        if ($Target -eq 'Codex') {
            $cli = Find-BridgeCli 'codex'
            if (!$cli) { return 'cli_missing' }
            $query = Invoke-BridgeCli $cli @('mcp','get','--json','edge-browser')
            if ($query.Code -ne 0) {
                if ($query.Text -match "No MCP server named ['`"]?edge-browser['`"]? found") { return 'missing' }
                return 'unknown'
            }
            $config = $query.Text | ConvertFrom-Json -ErrorAction Stop
            if (!(Test-BridgeEntry $config.transport $Layout)) {
                if (Test-PortableCodexEntry $config $SourceExe) { return 'portable_copy' }
                return 'different_entry'
            }
            if ($null -ne $config.enabled -and !$config.enabled) { return 'disabled' }
            return 'configured'
        }
        $cli = Find-BridgeCli 'claude'
        if (!$cli) { return 'cli_missing' }
        $query = Invoke-BridgeCli $cli @('mcp','get','edge-browser')
        if ($query.Code -ne 0) {
            if ($query.Text -match '(?i)(no (?:mcp )?server (?:found|named)|server .+ not found|does not exist)') { return 'missing' }
            return 'unknown'
        }
        $info = $query.Text -replace ([char]27 + '\[[0-9;]*m'), ''
        $cmdLine = [regex]::Match($info,'(?im)^\s*Command:\s*(.+?)\s*$')
        $argsLine = [regex]::Match($info,'(?im)^\s*Args:\s*(.*?)\s*$')
        if (!$cmdLine.Success -or !$argsLine.Success) { return 'unknown' }
        $same = (Test-BridgePath ($cmdLine.Groups[1].Value.Trim().Trim('"')) $Layout.Exe) -and
            $argsLine.Groups[1].Value.Trim() -ceq 'mcp'
        if (!$same) { return 'different_entry' }
        if ($info -match '(?im)^\s*Scope:\s*(Project|Local)\b') { return 'different_scope' }
        if ($info -notmatch '(?im)^\s*Scope:\s*User\b') { return 'unknown' }
        return 'configured'
    } catch { return 'unknown' }
}

function Get-BridgeNativeState($Layout) {
    $userKey = $null
    $hostKey = $null
    try {
        $userKey = [Microsoft.Win32.RegistryKey]::OpenBaseKey('CurrentUser','Registry32')
        $hostKey = $userKey.OpenSubKey("Software\Microsoft\Edge\NativeMessagingHosts\$($Layout.HostName)")
        if ($null -eq $hostKey) { return 'missing_current_user_registration' }
        $manifest = [string]$hostKey.GetValue('')
        if (!(Test-BridgePath $manifest (Join-Path $Layout.Root 'native-host.json'))) { return 'different_manifest' }
        if (![IO.File]::Exists($manifest)) { return 'manifest_missing' }
        $json = [IO.File]::ReadAllText($manifest) | ConvertFrom-Json -ErrorAction Stop
        $origin = "chrome-extension://$($Layout.Id)/"
        if ($json.name -ne $Layout.HostName -or $json.type -ne 'stdio' -or
            !(Test-BridgePath $json.path $Layout.Exe) -or @($json.allowed_origins).Count -ne 1 -or
            $json.allowed_origins[0] -ne $origin) { return 'different_manifest' }
        if (![IO.File]::Exists($Layout.Exe)) { return 'executable_missing' }
        return 'registered'
    } catch { return 'unknown' }
    finally {
        if ($hostKey) { $hostKey.Dispose() }
        if ($userKey) { $userKey.Dispose() }
    }
}

function Get-BridgeProfiles($Layout) {
    $state = [ordered]@{ state = 'unknown'; profilesInspected = 0; registeredProfiles = 0; stablePathProfiles = 0; otherFolderProfiles = 0 }
    $userData = Join-Path $env:LOCALAPPDATA 'Microsoft\Edge\User Data'
    if (!([IO.Directory]::Exists($userData))) { return $state }
    foreach ($profile in (Get-ChildItem -LiteralPath $userData -Directory -ErrorAction SilentlyContinue)) {
        $read = $false; $found = $false; $stable = $false; $other = $false
        foreach ($name in @('Secure Preferences','Preferences')) {
            $file = Join-Path $profile.FullName $name
            if (![IO.File]::Exists($file)) { continue }
            try {
                $preferences = [IO.File]::ReadAllText($file) | ConvertFrom-Json -ErrorAction Stop
                $read = $true
                $entry = $preferences.extensions.settings.($Layout.Id)
                if ($null -ne $entry) {
                    $found = $true
                    if (Test-BridgePath $entry.path $Layout.Extension) { $stable = $true }
                    elseif ($entry.path -and [IO.Path]::IsPathRooted($entry.path)) { $other = $true }
                }
            } catch { continue }
        }
        if ($read) { $state.profilesInspected++ }
        if ($found) { $state.registeredProfiles++ }
        if ($stable) { $state.stablePathProfiles++ }
        elseif ($other) { $state.otherFolderProfiles++ }
    }
    if ($state.registeredProfiles) { $state.state = 'registration_seen' }
    elseif ($state.profilesInspected) { $state.state = 'not_seen_in_readable_standard_profiles' }
    return $state
}

function Read-BridgeEnvelope($Process, [int]$TimeoutMs) {
    $task = $Process.StandardOutput.ReadLineAsync()
    if (!$task.Wait($TimeoutMs)) { throw 'reply_timeout' }
    if (!$task.Result) { throw 'stdout_closed' }
    try { return $task.Result | ConvertFrom-Json -ErrorAction Stop }
    catch { throw 'invalid_json' }
}

function Read-BridgeReply($Process, [int]$Id, [string]$RetryInitialize, $Writer) {
    $timeout = if ($Id -eq 1) { 12000 } else { 6000 }
    $reply = Read-BridgeEnvelope $Process $timeout
    # Framework 4.x can emit its inherited console preamble before a redirected stdin
    # writer is available. Only a rejected, unparsed initialization may be sent again.
    if ($RetryInitialize -and $Id -eq 1 -and $null -eq $reply.id -and $reply.error.code -eq -32700) {
        $Writer.WriteLine($RetryInitialize)
        $reply = Read-BridgeEnvelope $Process $timeout
    }
    if ($null -ne $reply.error) { throw 'rpc_error' }
    if ($reply.jsonrpc -ne '2.0' -or $reply.id -ne $Id -or $null -eq $reply.result) { throw 'unexpected_reply' }
    return $reply.result
}

function Get-BridgeRuntime($Layout) {
    $state = [ordered]@{ initialize = 'unverified'; version = $null; tools = 'unverified'; toolNames = @()
        sharing = 'unknown'; mode = $null; pageReadable = $null; error = $null }
    if (![IO.File]::Exists($Layout.Exe)) { $state.initialize = 'executable_missing'; return $state }
    $process = New-Object Diagnostics.Process
    $stage = 'launch'
    $writer = $null
    try {
        $start = New-Object Diagnostics.ProcessStartInfo
        $start.FileName = $Layout.Exe; $start.Arguments = 'mcp'
        $start.UseShellExecute = $false; $start.CreateNoWindow = $true
        $start.RedirectStandardInput = $true; $start.RedirectStandardOutput = $true; $start.RedirectStandardError = $true
        $utf8 = [Text.UTF8Encoding]::new($false)
        $start.StandardOutputEncoding = $utf8
        if ($start.psobject.Properties['StandardInputEncoding']) { $start.StandardInputEncoding = $utf8 }
        $process.StartInfo = $start
        $null = $process.Start()
        $null = $process.StandardError.ReadToEndAsync()
        $stage = 'initialize'
        $inputStream = $process.StandardInput
        $writer = [IO.StreamWriter]::new($inputStream.BaseStream, $utf8, 4096, $true)
        $writer.AutoFlush = $true
        $hello = '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"edge-bridge-doctor","version":"1"}}}'
        $writer.WriteLine($hello)
        $retry = if ($inputStream.Encoding.GetPreamble().Length) { $hello } else { $null }
        $init = Read-BridgeReply $process 1 $retry $writer
        if ($init.serverInfo.name -ne 'edge-agent-bridge' -or !$init.protocolVersion) { throw 'unexpected_server' }
        $state.initialize = 'ok'
        $state.version = $init.serverInfo.version
        $stage = 'tools_list'
        $writer.WriteLine('{"jsonrpc":"2.0","method":"notifications/initialized"}')
        $writer.WriteLine('{"jsonrpc":"2.0","id":2,"method":"tools/list"}')
        $list = Read-BridgeReply $process 2
        $state.toolNames = @($list.tools | ForEach-Object { $_.name })
        $required = @('edge_status','edge_read_page','edge_click','edge_fill','edge_select','edge_scroll')
        if (@($required | Where-Object { $_ -notin $state.toolNames }).Count) { $state.tools = 'missing_tools'; throw 'incomplete_tool_list' }
        $state.tools = 'ok'
        $stage = 'sharing'
        $writer.WriteLine('{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"edge_status","arguments":{}}}')
        $reply = Read-BridgeReply $process 3
        if ($reply.isError) { throw 'tool_error' }
        $status = $reply.content[0].text | ConvertFrom-Json -ErrorAction Stop
        if ($status.shared -isnot [bool]) { throw 'invalid_status' }
        if (!$status.shared) { $state.sharing = 'not_shared'; $state.pageReadable = $false; return $state }
        $state.sharing = 'shared'
        $state.mode = $status.mode
        if ($status.pageAvailable -is [bool] -and !$status.pageAvailable) {
            $state.pageReadable = $false
            return $state
        }
        $stage = 'page_read'
        $writer.WriteLine('{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"edge_read_page","arguments":{}}}')
        $reply = Read-BridgeReply $process 4
        if ($reply.isError) { throw 'tool_error' }
        $page = $reply.content[0].text | ConvertFrom-Json -ErrorAction Stop
        if ($page.text -isnot [string] -or $null -eq $page.psobject.Properties['elements']) { throw 'invalid_page_result' }
        $state.pageReadable = $true
    } catch {
        $reason = $_.Exception.Message
        if ($reason -notin @('reply_timeout','stdout_closed','invalid_json','rpc_error','unexpected_reply','unexpected_server',
            'incomplete_tool_list','tool_error','invalid_status','invalid_page_result')) { $reason = $_.Exception.GetType().Name }
        $state.error = [ordered]@{ stage = $stage; reason = $reason }
    }
    finally {
        if ($writer) { try { $writer.Dispose() } catch { } }
        try { $process.StandardInput.Close() } catch { }
        try { if (!$process.WaitForExit(400)) { $process.Kill(); $process.WaitForExit() } } catch { }
        $process.Dispose()
    }
    return $state
}

# Install.ps1 reuses these read-only checks by dot-sourcing this file.
if ($MyInvocation.InvocationName -eq '.') { return }
$layout = Get-BridgeLayout
$target = Select-BridgeClient $Client
$skill = Get-BridgeSkillPath $target
$skillState = 'not_applicable'
if ($skill) { $skillState = if ([IO.File]::Exists($skill)) { 'file_present' } else { 'missing' } }
[ordered]@{
    nativeHost = Get-BridgeNativeState $layout
    client = [ordered]@{ name = $target; configuration = Get-BridgeClientState $target $layout; skill = $skillState }
    genericConfiguration = Get-BridgeClientState 'Generic' $layout
    mcp = Get-BridgeRuntime $layout
    edgeProfiles = Get-BridgeProfiles $layout
} | ConvertTo-Json -Depth 6
