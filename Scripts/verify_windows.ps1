# Verify the utm-win11-arm64 runner (Windows 11 ARM64 in UTM): toolchains, MSVC ARM64, Windows SDK, WebView2,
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
    throw 'FastMD Windows validation must run in Windows 11.'
}

if ($env:PROCESSOR_ARCHITECTURE -ne 'ARM64') {
    throw "This UTM environment must be Windows 11 ARM64; found $($env:PROCESSOR_ARCHITECTURE)."
}

foreach ($command in @('git', 'rustc', 'cargo', 'node', 'npm')) {
    Require-Command $command
}

if (([int]((node --version).TrimStart('v').Split('.')[0])) -ne 24) {
    throw "FastMD requires Node 24; found $(node --version)."
}

$rustHost = (rustc -Vv | Where-Object { $_ -like 'host: *' }).Replace('host: ', '').Trim()
if ($rustHost -ne 'aarch64-pc-windows-msvc') {
    throw "Windows ARM64 requires the aarch64-pc-windows-msvc Rust host toolchain; found $rustHost."
}

$vswhereCandidates = @(
    (Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'),
    (Join-Path $env:ProgramFiles 'Microsoft Visual Studio\Installer\vswhere.exe')
)
$vswhere = $vswhereCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $vswhere) {
    throw 'Visual Studio 2022 Build Tools were not found. Install Desktop development with C++.'
}

$visualStudioPath = & $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.ARM64 -property installationPath
if (-not $visualStudioPath -or -not (Test-Path (Join-Path $visualStudioPath 'VC\Tools\MSVC'))) {
    throw 'Visual Studio is missing the ARM64 MSVC v143 tools. Modify the Build Tools installation and add them.'
}

$vsDevCmd = Join-Path $visualStudioPath 'Common7\Tools\VsDevCmd.bat'
if (-not (Test-Path $vsDevCmd)) {
    throw 'Visual Studio Build Tools does not contain VsDevCmd.bat.'
}

& cmd.exe /d /s /c "`"$vsDevCmd`" -no_logo -arch=arm64 -host_arch=arm64 && set" |
    ForEach-Object {
        if ($_ -match '^([^=]+)=(.*)$') {
            [Environment]::SetEnvironmentVariable($matches[1], $matches[2], 'Process')
        }
    }
if ($LASTEXITCODE -ne 0) {
    throw 'Unable to load the Visual Studio ARM64 developer environment.'
}

foreach ($command in @('cl', 'link', 'cmake')) {
    if (-not (Get-Command $command -ErrorAction SilentlyContinue)) {
        throw "Visual Studio ARM64 developer environment is missing $command. Add the ARM64 MSVC and CMake tools in Build Tools."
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
        bash Scripts/build_matrix.sh --dry-run --all --runner utm-win11-arm64
    }
    Write-Host 'Windows 11 build/test checks passed. Perform the Explorer selection + Space validation in Docs/Development_Environments.md.'
}
finally {
    Pop-Location
}
