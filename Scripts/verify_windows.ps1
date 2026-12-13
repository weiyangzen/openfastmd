# Verify the physical Windows 11 host (win-host-x64): toolchains, MSVC, Windows SDK, WebView2,
# then the Windows desktop checks and the build-matrix plan of this runner (run from Git Bash's bash when present).
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path

function Require-Command([string]$Name) {
    if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
        throw "Missing required command: $Name"
    }
}

$operatingSystem = Get-CimInstance Win32_OperatingSystem
if ($operatingSystem.Caption -notmatch 'Windows 11') {
    throw 'FastMD Windows validation must run on Windows 11.'
}

switch ($env:PROCESSOR_ARCHITECTURE) {
    'AMD64' {
        $expectedRustHost = 'x86_64-pc-windows-msvc'
        $vsComponent = 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64'
        $vsArch = 'amd64'
    }
    'ARM64' {
        $expectedRustHost = 'aarch64-pc-windows-msvc'
        $vsComponent = 'Microsoft.VisualStudio.Component.VC.Tools.ARM64'
        $vsArch = 'arm64'
    }
    default {
        throw "Unsupported Windows architecture: $($env:PROCESSOR_ARCHITECTURE). Expected AMD64 or ARM64."
    }
}

foreach ($command in @('git', 'rustc', 'cargo', 'node', 'npm')) {
    Require-Command $command
}

if (([int]((node --version).TrimStart('v').Split('.')[0])) -ne 24) {
    throw "FastMD requires Node 24; found $(node --version)."
}

$rustHost = (rustc -Vv | Where-Object { $_ -like 'host: *' }).Replace('host: ', '').Trim()
if ($rustHost -ne $expectedRustHost) {
    throw "Windows $env:PROCESSOR_ARCHITECTURE requires the $expectedRustHost Rust host toolchain; found $rustHost."
}

$vswhereCandidates = @(
    (Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'),
    (Join-Path $env:ProgramFiles 'Microsoft Visual Studio\Installer\vswhere.exe')
)
$vswhere = $vswhereCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $vswhere) {
    throw 'Visual Studio 2022 Build Tools were not found. Install Desktop development with C++.'
}

$visualStudioPath = & $vswhere -latest -products * -requires $vsComponent -property installationPath
if (-not $visualStudioPath -or -not (Test-Path (Join-Path $visualStudioPath 'VC\Tools\MSVC'))) {
    throw "Visual Studio is missing $vsComponent. Modify the Build Tools installation and add it."
}

$vsDevCmd = Join-Path $visualStudioPath 'Common7\Tools\VsDevCmd.bat'
if (-not (Test-Path $vsDevCmd)) {
    throw 'Visual Studio Build Tools does not contain VsDevCmd.bat.'
}

& cmd.exe /d /s /c "`"$vsDevCmd`" -no_logo -arch=$vsArch -host_arch=$vsArch && set" |
    ForEach-Object {
        if ($_ -match '^([^=]+)=(.*)$') {
            [Environment]::SetEnvironmentVariable($matches[1], $matches[2], 'Process')
        }
    }
if ($LASTEXITCODE -ne 0) {
    throw "Unable to load the Visual Studio $vsArch developer environment."
}

foreach ($command in @('cl', 'link', 'cmake')) {
    if (-not (Get-Command $command -ErrorAction SilentlyContinue)) {
        throw "Visual Studio $vsArch developer environment is missing $command. Add the MSVC and CMake tools in Build Tools."
    }
}

$windowsSdk = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows Kits\Installed Roots' -ErrorAction SilentlyContinue
if (-not $windowsSdk.KitsRoot10 -or -not (Test-Path (Join-Path $windowsSdk.KitsRoot10 'Include'))) {
    throw 'A Windows 11 SDK was not found. Add a Windows 11 SDK in Visual Studio Build Tools.'
}

$webView2 = Get-ChildItem @(
    'HKLM:\SOFTWARE\Microsoft\EdgeUpdate\Clients',
    'HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients'
) -ErrorAction SilentlyContinue |
    ForEach-Object { Get-ItemProperty $_.PSPath } |
    Where-Object { $_.name -match 'WebView2' } |
    Select-Object -First 1
if (-not $webView2) {
    throw 'Microsoft Edge WebView2 Runtime was not found. Install the Evergreen WebView2 Runtime.'
}

Push-Location $repoRoot
try {
    Write-Host "Windows: $($operatingSystem.Caption) / $env:PROCESSOR_ARCHITECTURE"
    Write-Host "Visual Studio: $visualStudioPath"
    rustc --version
    cargo --version
    node --version
    npm --version
    cargo check --workspace
    cargo test -p fastmd-contracts -p fastmd-core -p fastmd-render -p fastmd-platform-windows
    npm --prefix ui ci
    npm --prefix ui run test:desktop-shell-integration
    npm --prefix apps/desktop-tauri ci
    npm --prefix apps/desktop-tauri run check
    if ((Get-Command bash -ErrorAction SilentlyContinue) -and (Get-Command python3 -ErrorAction SilentlyContinue)) {
        bash Scripts/build_matrix.sh --dry-run --all --runner win-host-x64
    }
    Write-Host 'Windows 11 build/test checks passed. Perform the Explorer selection + Space validation in Docs/Development_Environments.md.'
}
finally {
    Pop-Location
}
