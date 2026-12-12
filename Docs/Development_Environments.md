# FastMD Development Environments

FastMD ships 16 artifacts: two editions (`open`, `closed`) times six hosts (macOS, Windows, Ubuntu 24.04, iOS,
Android, Web), expanded by architecture. Every cell is declared once in `release/matrix.json`; one driver,
`Scripts/build_matrix.sh`, builds them. Machines are addressed by **logical runner names** only:

| Runner | Machine | Builds / verifies |
| --- | --- | --- |
| `mac-host` | Apple silicon macOS host (Xcode, Swift, Rust stable, Node 24, JDK 17, Android SDK, UTM) | macOS universal app + dmg (both editions), iOS simulator build + unsigned archive, Android apk + aab, Swift/Vitest suites; hosts the two UTM VMs, the iOS simulator and the Android emulators |
| `utm-win11-arm64` | Windows 11 ARM64 VM in UTM (Explorer, WebView2, MSVC ARM64 Build Tools) | Windows arm64 NSIS installers; Explorer selection + Space acceptance; x64 installers run under emulation |
| `utm-ubuntu2404-arm64` | Ubuntu 24.04 ARM64 VM in UTM (GNOME, Nautilus) | Ubuntu arm64 `.deb`; Nautilus acceptance in GNOME Wayland and X11 |
| `ci-linux-x64` | Local x86_64 Linux CI machine (Ubuntu 24.04, docker) | amd64 lane: Rust/TS suites, Ubuntu amd64 `.deb`, Windows x64 cross-build (experimental), Web static sites |

Runner addresses and accounts are never written into the repository. They come from environment variables
(see `.envrc.example`); this document, `release/matrix.json`, `Scripts/` and `ci/local/` name runners only.

## Version and identity

`VERSION` is the only version source and `release/identity.json` the only source of edition identity
(display name, bundle ids / applicationId / Tauri identifier, `.deb` and installer names, log and app-data
directory names). `tools/fm_release/fm_release` derives every toolchain value from them:

```bash
tools/fm_release/fm_release check            # VERSION SemVer, identity.json schema, matrix.json; reports manifest drift
tools/fm_release/fm_release check --strict   # same, and fails on drift
tools/fm_release/fm_release derive --edition open --host android --format json
tools/fm_release/fm_release apply --edition closed --host ubuntu --target build/stage/x   # staging copy only
```

`check` exits non-zero only for a malformed `VERSION`, `release/identity.json` or `release/matrix.json`; version
or identifier drift of the product manifests (Cargo, Tauri, Xcode, Android Gradle, `ui/`) is reported. The
FM-M-08 gate and journey J-14 run plain `check`; `--strict` becomes the release check once the host items have
switched their manifests to derived values. `apply` refuses any target inside the source tree except below `build/`.

## Build matrix

```bash
Scripts/build_matrix.sh --list                      # the 16 ship cell ids
Scripts/build_matrix.sh --dry-run --all             # runner, builder, action and missing prerequisites per cell
Scripts/build_matrix.sh --cell open-macos-universal # build one cell (repeat --cell for more)
Scripts/build_matrix.sh --all [--runner mac-host]   # build every ship cell (of one build runner)
```

A built cell is `build/matrix/<cell>/`: the artifacts, `cell.json` (`id`, `edition`, `host`, `arch`, `version`,
`identity`) and `build.json` (commit, runner, artifact SHA-256). Each host has one builder (macOS: `xcodebuild` +
`hdiutil`; iOS: `xcodebuild` simulator build and unsigned archive; Android: Gradle `assembleRelease bundleRelease`;
Windows/Ubuntu: `tauri build`; Web: the `ui/` Vite build). The edition reaches a host only through the WebBundle
build (`FASTMD_WIRING_ENTRY`) and the derived identity (`FASTMD_*` variables, `build/stage/<cell>/` override files:
`tauri.conf.override.json`, `xcodebuild.args`, `fastmd-gradle.properties`, `fastmd-release.json`). After a build the
driver checks that every artifact embeds the derived identifier and version (Info.plist, `aapt2 dump badging`,
`dpkg-deb -f`); only then is `cell.json` written.

Where a cell is built:

- on this machine when it is the cell's build runner (`FM_RUNNER`, otherwise detected) or the cell is `noarch`;
- on `ci-linux-x64` when `FM_CI_*` is configured: all such cells go to the runner as one merged batch through
  `ci/local/ci.sh` and their `build/matrix/<cell>/` directories are copied back;
- otherwise the driver prints `needs-runner <name> <cell>`: run `Scripts/build_matrix.sh --all --runner <name>` on
  that runner and copy its `build/matrix/<cell>/` back; `--all` accepts such a cell when its `build.json` names the
  current `HEAD` (clean tree) and every artifact hash matches.

Hosts whose packages do not exist yet fail loudly with the missing path and its owning blueprint item (for
example `packages/endpoints/desktop/web` and `ui/web/index.html`, owner FM-D-06); no placeholder artifact is
produced. `--list` and `--dry-run` always succeed; `--all` exits non-zero while any ship cell is not built.

## Local CI (`ci-linux-x64`)

```bash
export FM_CI_HOST=... FM_CI_USER=...        # or FM_CI_SSH / FM_CI_SCP command overrides
ci/local/ci.sh probe                        # JSON: arch, os, cores, memory, docker, kvm, cargo, node, Windows x64 VM
id=$(ci/local/ci.sh submit HEAD)            # git bundle + SHA-256 -> ~/local-ci/fastmd/candidates/<id>/, clean clone in runs/<id>/
ci/local/ci.sh run "$id" 'cargo test --workspace --exclude fastmd-desktop-tauri'   # build/ci/<id>/result.json + run.log
ci/local/ci.sh fetch "$id" build/matrix     # copy run outputs to build/ci/<id>/tree/
ci/local/ci.sh clean "$id"
```

`FM_CI_SSH` is called as `$FM_CI_SSH '<remote command string>'`; `FM_CI_SCP` as `$FM_CI_SCP <src> <dst>` with the
remote side written `REMOTE:<path>` (relative to the runner's home). The driver does not rely on the transport's
exit status: remote commands report theirs through a sentinel line, uploads are verified by hash on the runner and
downloads by their presence locally. Only committed `HEAD` (or the given revision) is submitted. The protocol
directory is `~/local-ci/fastmd/` (`FM_CI_ROOT` overrides it); other repositories' directories under `~/local-ci/`
are never touched. The probe decides the Windows x64 verification level: without a Windows x64 VM on the runner,
x64 installers are verified under emulation on `utm-win11-arm64` and flagged as such in the closure report.

## Standard local suite

```bash
Scripts/run_local_checks.sh        # cargo test (without the Tauri crate until FM-D-03), swift test apps/macos,
                                   # ui vitest, tools/fm_gates/selfcheck.sh, Tests/acceptance/run.sh --list
Scripts/run_local_checks.sh --ci   # the same batch (without Swift) on ci-linux-x64
```

`ios/` is not part of the suite until FM-B-01 removes its known-red evidence tests.

## mac-host

Requires Homebrew, Xcode, Android Studio with its command-line tools, and a network connection:

```bash
Scripts/bootstrap_host_macos.sh    # Rust stable, OpenJDK 17, Node 24, UTM, Android API 27/35 + two ARM64 AVDs, npm deps
Scripts/verify_host_macos.sh       # toolchains, SDK packages, AVDs, macOS tests, iOS simulator build, desktop checks
Scripts/verify_android_emulators.sh [fastmd-api-27|fastmd-api-35]   # serial emulator instrumentation tests
Scripts/verify_utm_vms.sh [all|ubuntu|windows]                      # UTM VM configuration, without starting a VM
```

The iOS simulator runtime is installed from Xcode Settings > Components; check it with
`xcrun simctl list runtimes`. The Android verifier refuses to start while another emulator or connected-test
Gradle task is running, which prevents concurrent install/uninstall races.

## utm-win11-arm64

Create an ARM64 virtualization VM in UTM from a Windows 11 ARM64 ISO obtained through a licensed Microsoft source
(6 vCPU, 12 GB RAM or more, 100 GB NVMe disk, NAT, UEFI + TPM 2.0). The product-key, licence, account and activation
choices belong to the licensed user and cannot be automated. Run Windows Update, eject the installation ISO, then
clone FastMD inside the guest (never compile from a UTM shared folder) and run in PowerShell:

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\Scripts\bootstrap_windows.ps1    # Git, Node 24 (SHA-256 verified MSI), Rustup, WebView2, VS 2022 Build Tools (ARM64)
.\Scripts\verify_windows.ps1       # Windows 11 ARM64, Node 24, aarch64 MSVC host, Windows SDK, WebView2, desktop checks
```

Sign out and in after the bootstrap so the tools are on `PATH`. Explorer acceptance is selection + Space only:
select exactly one local `.md` file in Explorer and press Space; record the structured evidence log described in
`Tests/acceptance/evidence/SCHEMA.md`.

## utm-ubuntu2404-arm64

Create an ARM64 VM from the official Ubuntu 24.04 LTS Desktop ISO (6 vCPU, 10 GB RAM or more, 80 GB disk, NAT),
install to its single disk and create the developer account interactively. Clone FastMD inside the guest from your
development remote, then:

```bash
Scripts/bootstrap_ubuntu_2404.sh   # GTK/WebKit/Tauri build dependencies, Nautilus, Rust stable, Node 24, npm deps
Scripts/verify_ubuntu.sh           # in GNOME Wayland, then again in "Ubuntu on Xorg"
```

Nautilus acceptance is selection + Space only, recorded once per session type.

## Daily routine

1. On each machine, fetch and fast-forward from the development remote; never share a live checkout between host and guest.
2. Run `Scripts/run_local_checks.sh` (or `--ci`) before integrating.
3. Build the cells you touched with `Scripts/build_matrix.sh --cell <id>`; host acceptance evidence goes to
   `Tests/acceptance/evidence/` as structured text logs, never screenshots.
