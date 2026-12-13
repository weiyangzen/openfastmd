# Provision the physical Windows 11 host (win-host-x64) for the Windows cells of release/matrix.json.
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'

function Require-Command([string]$Name) {
    if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
        throw "Missing required command: $Name"
    }
}

function Install-WingetPackage([string]$Id, [string[]]$AdditionalArguments = @()) {
    $arguments = @(
        'install',
        '--id', $Id,
        '--exact',
        '--silent',
        '--accept-package-agreements',
        '--accept-source-agreements'
    ) + $AdditionalArguments

    Write-Host "==> Installing $Id"
    & winget @arguments
    if ($LASTEXITCODE -ne 0) {
        throw "winget failed while installing $Id (exit code $LASTEXITCODE)."
    }
}

function Install-Node24([string]$MsiArch) {
    $currentNode = Get-Command node -ErrorAction SilentlyContinue
    if ($currentNode -and ((& node --version) -match '^v24\.')) {
        Write-Host "==> Node 24 already available: $(& node --version)"
        return
    }

    $temporaryDirectory = Join-Path ([System.IO.Path]::GetTempPath()) "fastmd-node24-$PID"
    New-Item -ItemType Directory -Path $temporaryDirectory -Force | Out-Null
    try {
        $checksumsPath = Join-Path $temporaryDirectory 'SHASUMS256.txt'
        Invoke-WebRequest -Uri 'https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt' -OutFile $checksumsPath

        $pattern = "^([a-fA-F0-9]{64})\s+\*?(node-v24\.\d+\.\d+-$MsiArch\.msi)$"
        $checksumMatch = Select-String -Path $checksumsPath -Pattern $pattern |
            Select-Object -First 1
        if (-not $checksumMatch) {
            throw "The official Node 24 checksum manifest did not contain a $MsiArch MSI."
        }

        $expectedChecksum = $checksumMatch.Matches[0].Groups[1].Value.ToUpperInvariant()
        $installerName = $checksumMatch.Matches[0].Groups[2].Value
        $installerPath = Join-Path $temporaryDirectory $installerName
        Invoke-WebRequest -Uri "https://nodejs.org/dist/latest-v24.x/$installerName" -OutFile $installerPath

        $actualChecksum = (Get-FileHash -Path $installerPath -Algorithm SHA256).Hash.ToUpperInvariant()
        if ($actualChecksum -ne $expectedChecksum) {
            throw "Node 24 SHA-256 mismatch for $installerName."
        }

        Write-Host "==> Installing Node 24 ($installerName)"
        & msiexec.exe /i $installerPath /qn /norestart
        if ($LASTEXITCODE -notin 0, 3010) {
            throw "Node 24 MSI installation failed (exit code $LASTEXITCODE)."
        }
    }
    finally {
        Remove-Item -LiteralPath $temporaryDirectory -Recurse -Force -ErrorAction SilentlyContinue
    }
}

$operatingSystem = Get-CimInstance Win32_OperatingSystem
if ($operatingSystem.Caption -notmatch 'Windows 11') {
    throw 'FastMD Windows bootstrap must run on Windows 11.'
}

$msiArch = switch ($env:PROCESSOR_ARCHITECTURE) {
    'AMD64' { 'x64' }
    'ARM64' { 'arm64' }
    default { throw "Unsupported Windows architecture: $($env:PROCESSOR_ARCHITECTURE). Expected AMD64 or ARM64." }
}

Require-Command winget

Install-WingetPackage 'Git.Git'
Install-Node24 $msiArch
Install-WingetPackage 'Rustlang.Rustup'
Install-WingetPackage 'Microsoft.EdgeWebView2Runtime'
Install-WingetPackage 'Microsoft.VisualStudio.2022.BuildTools' @(
    '--override',
    '--wait --passive --norestart --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended --add Microsoft.VisualStudio.Component.VC.Tools.x86.x64 --add Microsoft.VisualStudio.Component.VC.Tools.ARM64 --add Microsoft.VisualStudio.Component.VC.CMake.Project --add Microsoft.VisualStudio.Component.Windows11SDK.26100'
)

Write-Host @'
Windows tooling installation is complete. Sign out and back in (or open a new
PowerShell window) so Git, Node, and Rustup are on PATH. To cross-compile ARM64
installers from x64, also add the Rust target:

  rustup target add aarch64-pc-windows-msvc

Then clone FastMD and run:

  Set-ExecutionPolicy -Scope Process Bypass
  .\Scripts\verify_windows.ps1
'@
