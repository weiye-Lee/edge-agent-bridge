$ErrorActionPreference = 'Stop'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (!(Test-Path -LiteralPath $compiler)) {
    $compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe'
}
Push-Location -LiteralPath $PSScriptRoot
try {
    & $compiler /nologo /optimize+ /warnaserror+ /target:exe /platform:anycpu /out:EdgeAgent.exe /r:System.Web.Extensions.dll /resource:host\tools.json,tools.json host\Program.cs host\NativeBridge.cs
    if ($LASTEXITCODE -ne 0) { throw 'Build failed.' }
} finally { Pop-Location }
