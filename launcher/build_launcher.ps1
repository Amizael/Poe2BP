# SPDX-License-Identifier: GPL-3.0-only
# Compiles Poe2BP-Launcher.exe using the built-in Windows .NET Framework 4.8 C# compiler (csc.exe)
param(
    [string]$OutputPath = ""
)

$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot = Split-Path -Parent $ScriptDir
$SourceFile = Join-Path $ScriptDir "Launcher.cs"
$IconFile = Join-Path $RepoRoot "assets\poe2bp.ico"

if ([string]::IsNullOrWhiteSpace($OutputPath)) {
    $OutputPath = Join-Path $ScriptDir "Poe2BP-Launcher.exe"
}

$CscCandidates = @(
    "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe",
    "$env:WINDIR\Microsoft.NET\Framework\v4.0.30319\csc.exe"
)

$CscExe = $CscCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $CscExe) {
    throw "Compilador nativo csc.exe (.NET Framework 4.8) nao encontrado no Windows."
}

$OutDir = Split-Path -Parent $OutputPath
if (-not [string]::IsNullOrWhiteSpace($OutDir) -and -not (Test-Path $OutDir)) {
    New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
}

Write-Host "Compilando Poe2BP-Launcher.exe via $CscExe..."
$CscArgs = @(
    "/nologo",
    "/target:winexe",
    "/optimize+",
    "/platform:anycpu",
    "/out:$OutputPath",
    "/r:System.dll",
    "/r:System.Core.dll",
    "/r:System.Drawing.dll",
    "/r:System.Windows.Forms.dll",
    "/r:System.Net.Http.dll",
    "/r:System.IO.Compression.dll",
    "/r:System.IO.Compression.FileSystem.dll"
)
if (Test-Path $IconFile) {
    $CscArgs += "/win32icon:$IconFile"
}
$CscArgs += "$SourceFile"
& $CscExe @CscArgs

if ($LASTEXITCODE -ne 0 -or -not (Test-Path $OutputPath)) {
    throw "Falha ao compilar Poe2BP-Launcher.exe (codigo $LASTEXITCODE)."
}

$Hash = (Get-FileHash -Path $OutputPath -Algorithm SHA256).Hash.ToLowerInvariant()
$ShaFile = "$OutputPath.sha256"
"$Hash  $(Split-Path -Leaf $OutputPath)" | Set-Content -Path $ShaFile -Encoding UTF8

$SizeKb = [Math]::Round((Get-Item $OutputPath).Length / 1KB, 1)
Write-Host "Concluido: $OutputPath ($SizeKb KB)"
Write-Host "SHA-256:   $Hash"
