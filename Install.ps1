#Requires -Version 5.1
[CmdletBinding()]
param([ValidateSet('Auto','Codex','ClaudeCode','Generic')][string]$Client = 'Auto')

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Doctor.ps1') -Client $Client

$language = $env:EDGE_AGENT_LANGUAGE
if ([string]::IsNullOrWhiteSpace($language)) { $language = [Globalization.CultureInfo]::CurrentUICulture.Name }
$tags = $language.Trim().ToLowerInvariant().Replace('_', '-').Split('-')
$locale = 'en'
if ($tags[0] -eq 'zh') {
    $locale = 'zh_CN'
    if ($tags -notcontains 'hans' -and ($tags -match '^(hant|tw|hk|mo|cht)$')) { $locale = 'zh_TW' }
}
$catalog = [IO.File]::ReadAllText((Join-Path $PSScriptRoot "extension\_locales\$locale\messages.json")) | ConvertFrom-Json
function Get-InstallMessage([string]$Key, [object[]]$Values = @()) {
    $catalog.$Key.message -f $Values
}

function Copy-BridgeFile([string]$Source, [string]$Destination) {
    if ([IO.File]::Exists($Destination) -and
        (Get-BridgeHash $Source) -eq (Get-BridgeHash $Destination)) { return }
    $dir = [IO.Path]::GetDirectoryName($Destination)
    [void][IO.Directory]::CreateDirectory($dir)
    $tmp = Join-Path $dir ([Guid]::NewGuid().ToString('N') + '.tmp')
    try {
        [IO.File]::Copy($Source, $tmp)
        if ([IO.File]::Exists($Destination)) { [IO.File]::Replace($tmp, $Destination, [NullString]::Value) }
        else { [IO.File]::Move($tmp, $Destination) }
    } finally { if ([IO.File]::Exists($tmp)) { [IO.File]::Delete($tmp) } }
}

function Test-LegacyBridgeEntry($Entry, [string]$ManifestKey) {
    # The previous portable package registered the executable beside its extension.
    if (!$Entry.command -or ![IO.Path]::IsPathRooted($Entry.command) -or
        [IO.Path]::GetFileName($Entry.command) -ne 'EdgeAgent.exe' -or
        @($Entry.args).Count -ne 1 -or $Entry.args[0] -cne 'mcp') { return $false }
    try {
        $file = Join-Path ([IO.Path]::GetDirectoryName($Entry.command)) 'extension\manifest.json'
        $record = [IO.File]::ReadAllText($file) | ConvertFrom-Json
        return $ManifestKey -and $record.key -ceq $ManifestKey
    } catch { return $false }
}

$layout = Get-BridgeLayout
$target = Select-BridgeClient $Client
$sourceExe = Join-Path $PSScriptRoot 'EdgeAgent.exe'
$sourceExtension = Join-Path $PSScriptRoot 'extension'
$sourceManifest = Join-Path $sourceExtension 'manifest.json'
$manifest = [IO.File]::ReadAllText($sourceManifest) | ConvertFrom-Json
$skillSource = Join-Path $PSScriptRoot 'skills\edge-agent-bridge\SKILL.md'
$skillPath = Get-BridgeSkillPath $target

if ($skillPath) {
    $state = Get-BridgeClientState $target $layout $sourceExe
    switch ($state) {
        'missing' {}
        'configured' {}
        'portable_copy' {}
        'cli_missing' { throw (Get-InstallMessage 'installerMissingCli' @($target)) }
        'unknown' { throw (Get-InstallMessage 'installerUnknown' @($target)) }
        default { throw (Get-InstallMessage 'installerConflict' @($target, $state)) }
    }
    $skillHash = Get-BridgeHash $skillSource
    $stamp = Join-Path $layout.Root ("skill-$target.sha256")
    if ([IO.File]::Exists($skillPath)) {
        $current = Get-BridgeHash $skillPath
        if ($current -ne $skillHash -and
            (!([IO.File]::Exists($stamp)) -or [IO.File]::ReadAllText($stamp).Trim() -ne $current)) {
            throw (Get-InstallMessage 'installerSkillConflict' @($skillPath))
        }
    }
}

$setupNeeded = (Get-BridgeNativeState $layout) -ne 'registered' -or
    (Get-BridgeClientState 'Generic' $layout) -ne 'configured'
if ($setupNeeded -and [IO.File]::Exists($layout.Config)) {
    $old = [IO.File]::ReadAllText($layout.Config) | ConvertFrom-Json
    $otherTopLevel = @($old.psobject.Properties.Name | Where-Object { $_ -ne 'mcpServers' })
    $otherServers = @($old.mcpServers.psobject.Properties.Name | Where-Object { $_ -and $_ -ne 'edge-browser' })
    $entry = $old.mcpServers.'edge-browser'
    if ($otherTopLevel.Count -or $otherServers.Count -or ($entry -and
        !(Test-BridgeEntry $entry $layout) -and !(Test-LegacyBridgeEntry $entry $manifest.key))) {
        throw (Get-InstallMessage 'installerConfigConflict' @($layout.Config))
    }
}

if (![IO.File]::Exists($sourceExe)) { & (Join-Path $PSScriptRoot 'Build.ps1') }
Copy-BridgeFile $sourceExe $layout.Exe
foreach ($file in (Get-ChildItem -LiteralPath $sourceExtension -File -Recurse)) {
    if ($file.FullName -eq $sourceManifest) { continue }
    $relative = $file.FullName.Substring($sourceExtension.Length + 1)
    Copy-BridgeFile $file.FullName (Join-Path $layout.Extension $relative)
}
Copy-BridgeFile $sourceManifest (Join-Path $layout.Extension 'manifest.json')
Copy-BridgeFile (Join-Path $PSScriptRoot 'Doctor.ps1') (Join-Path $layout.App 'Doctor.ps1')
if ($setupNeeded) {
    $setup = Invoke-BridgeCli $layout.Exe @('setup')
    if ($setup.Code -ne 0) { throw (Get-InstallMessage 'installerNativeFailed') }
    if ((Get-BridgeClientState 'Generic' $layout) -ne 'configured') { throw (Get-InstallMessage 'installerStdioFailed') }
}
if ($skillPath) {
    $state = Get-BridgeClientState $target $layout $sourceExe
    if ($state -in @('missing','portable_copy')) {
        if ($target -eq 'Codex') {
            $cli = Find-BridgeCli 'codex'
            $added = Invoke-BridgeCli $cli @('mcp','add','edge-browser','--',$layout.Exe,'mcp')
        } else {
            $cli = Find-BridgeCli 'claude'
            $added = Invoke-BridgeCli $cli @('mcp','add','--transport','stdio','--scope','user','edge-browser','--',$layout.Exe,'mcp')
        }
        if ((Get-BridgeClientState $target $layout) -ne 'configured') {
            throw (Get-InstallMessage 'installerClientFailed' @($target, $added.Code))
        }
    } elseif ($state -ne 'configured') {
        throw (Get-InstallMessage 'installerStateChanged' @($target, $state))
    }
    Copy-BridgeFile $skillSource $skillPath
    if (![IO.File]::Exists($stamp) -or [IO.File]::ReadAllText($stamp).Trim() -ne $skillHash) {
        [IO.File]::WriteAllText($stamp, $skillHash)
    }
}

Write-Output (Get-InstallMessage 'installedFor' @($target))
Write-Output (Get-InstallMessage 'configPath' @($layout.Config))
if ($skillPath) { Write-Output (Get-InstallMessage 'skillPath' @($skillPath)) }
$profiles = Get-BridgeProfiles $layout
if ($profiles.otherFolderProfiles -gt 0) {
    Write-Output (Get-InstallMessage 'reloadHint')
}
Write-Output (Get-InstallMessage 'loadHint')
Write-Output $layout.Extension
Write-Output (Get-InstallMessage 'shareHint')
if ($target -ne 'Generic') { Write-Output (Get-InstallMessage 'sessionHint' @($target)) }
$diagnosticCommand = 'powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File "{0}" -Client {1}' -f (Join-Path $layout.App 'Doctor.ps1'), $target
Write-Output (Get-InstallMessage 'diagnostics' @($diagnosticCommand))
