$ErrorActionPreference = 'Stop'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (!(Test-Path -LiteralPath $compiler)) {
    $compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe'
}
Push-Location -LiteralPath $PSScriptRoot
try {
    $locales = @('en','zh_CN','zh_TW') | ForEach-Object {
        "/resource:extension\_locales\$_\messages.json,locale.$_.json"
    }
    & $compiler /nologo /optimize+ /warnaserror+ /target:exe /platform:anycpu /out:EdgeAgent.exe /r:System.Web.Extensions.dll /resource:host\tools.json,tools.json @locales host\Program.cs host\NativeBridge.cs host\Messages.cs
    if ($LASTEXITCODE -ne 0) { throw 'Build failed.' }
} finally { Pop-Location }
