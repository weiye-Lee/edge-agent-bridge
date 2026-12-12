#Requires -Version 5.1
[CmdletBinding()]
param([ValidateSet('Auto','Codex','ClaudeCode','Generic')][string]$Client = 'Auto')

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Doctor.ps1') -Client $Client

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
        'cli_missing' { throw "$target CLI was not found. Install it or run Setup.cmd -Client Generic." }
        'unknown' { throw "$target could not verify the edge-browser entry. Check its MCP configuration and run setup again." }
        default { throw "$target already has an edge-browser entry ($state). Check that entry before installing." }
    }
    $skillHash = Get-BridgeHash $skillSource
    $stamp = Join-Path $layout.Root ("skill-$target.sha256")
    if ([IO.File]::Exists($skillPath)) {
        $current = Get-BridgeHash $skillPath
        if ($current -ne $skillHash -and
            (!([IO.File]::Exists($stamp)) -or [IO.File]::ReadAllText($stamp).Trim() -ne $current)) {
            throw "A different skill exists at $skillPath. Review it before installing."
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
        throw "The dedicated bridge configuration contains other settings. Preserve or relocate $($layout.Config) before setup."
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
    if ($setup.Code -ne 0) { throw 'The current-user Edge native host setup failed.' }
    if ((Get-BridgeClientState 'Generic' $layout) -ne 'configured') { throw 'The stdio configuration did not verify.' }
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
            throw "The bridge is installed, but $target did not confirm its edge-browser entry (CLI exit $($added.Code)). Check the client and rerun setup."
        }
    } elseif ($state -ne 'configured') {
        throw "$target's edge-browser entry changed during setup ($state). Check it before continuing."
    }
    Copy-BridgeFile $skillSource $skillPath
    if (![IO.File]::Exists($stamp) -or [IO.File]::ReadAllText($stamp).Trim() -ne $skillHash) {
        [IO.File]::WriteAllText($stamp, $skillHash)
    }
}

Write-Output "Installed Edge Agent Bridge for $target."
Write-Output "MCP configuration: $($layout.Config)"
if ($skillPath) { Write-Output "Agent skill: $skillPath" }
$profiles = Get-BridgeProfiles $layout
if ($profiles.otherFolderProfiles -gt 0) {
    Write-Output 'Edge already lists this bridge from another folder. If it points to this checkout, use Reload on its existing entry after an update.'
}
Write-Output "For first use in a profile, open edge://extensions, turn on Developer mode, choose Load unpacked, and select:"
Write-Output $layout.Extension
Write-Output 'In the Edge Agent Bridge toolbar, choose Share all websites and allow the first website access prompt. You can also share a single tab.'
if ($target -ne 'Generic') { Write-Output "Open a new $target session to use edge-browser." }
Write-Output "Diagnostics: powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File `"$(Join-Path $layout.App 'Doctor.ps1')`" -Client $target"
