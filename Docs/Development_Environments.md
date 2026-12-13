# FastMD Development Environments

FastMD ships 16 artifacts: two editions (`open`, `closed`) times six hosts (macOS, Windows, Ubuntu 24.04, iOS,
Android, Web), expanded by architecture. Every cell is declared once in `release/matrix.json`; one driver,
`Scripts/build_matrix.sh`, builds them. Machines are addressed by **logical runner names** only:

| Runner | Machine | Builds / verifies |
| --- | --- | --- |
| `mac-host` | Physical Apple Silicon macOS host (Xcode, Swift, Rust stable, Node 24, JDK 17, Android SDK) | macOS universal app + dmg (both editions), iOS simulator build + unsigned archive, Android apk + aab, Swift/Vitest suites; hosts the iOS simulator and Android emulators |
| `win-host-x64` | Physical Windows 11 x64 host (Explorer, WebView2, VS 2022 Build Tools x64 + ARM64) | Windows x64 NSIS installers + real-machine Explorer selection + Space T2 acceptance; Windows arm64 NSIS cross-compile |
| `ci-linux-x64` | Physical x86_64 Ubuntu 24.04 Desktop/CI host (GNOME Wayland + X11, Nautilus, Docker) | amd64 lane: Rust/TS suites, Ubuntu amd64 `.deb` + real-machine GNOME Wayland/X11 Nautilus T2 acceptance, Ubuntu arm64 `.deb` cross-compile, Web static sites, optional Windows x64 cross-compile fallback |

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
  that physical runner (`win-host-x64` or `ci-linux-x64`) and copy its `build/matrix/<cell>/` back; `--all` accepts
  such a cell when its `build.json` names the current `HEAD` (clean tree) and every artifact hash matches.

Hosts whose packages do not exist yet fail loudly with the missing path and its owning blueprint item (for
example `packages/endpoints/desktop/web` and `ui/web/index.html`, owner FM-D-06); no placeholder artifact is
produced. `--list` and `--dry-run` always succeed; `--all` exits non-zero while any ship cell is not built.

## Local CI (`ci-linux-x64`)

```bash
export FM_CI_HOST=... FM_CI_USER=...        # or FM_CI_SSH / FM_CI_SCP command overrides
ci/local/ci.sh probe                        # JSON: arch, os, cores, memory, docker, cargo, node, GNOME sessions, nautilus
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
are never touched. Real-machine Windows 11 x64 verification runs natively on the physical `win-host-x64` host, and
real-machine Ubuntu 24.04 GNOME Wayland/X11 verification runs natively on `ci-linux-x64`.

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
Scripts/bootstrap_host_macos.sh    # Rust stable, OpenJDK 17, Node 24, Android API 27/35 + two ARM64 AVDs, npm deps
Scripts/verify_host_macos.sh       # toolchains, SDK packages, AVDs, macOS tests, iOS simulator build, desktop checks
Scripts/verify_android_emulators.sh [fastmd-api-27|fastmd-api-35]   # serial emulator instrumentation tests
```

The iOS simulator runtime is installed from Xcode Settings > Components; check it with
`xcrun simctl list runtimes`. The Android verifier refuses to start while another emulator or connected-test
Gradle task is running, which prevents concurrent install/uninstall races.

## win-host-x64

On the physical Windows 11 x64 host (configured locally via `FM_WIN_HOST` / `FM_WIN_USER` in `.envrc`), clone FastMD
and run in PowerShell:

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\Scripts\bootstrap_windows.ps1    # Git, Node 24 (SHA-256 verified MSI), Rustup, WebView2, VS 2022 Build Tools (x64 + ARM64)
.\Scripts\verify_windows.ps1       # Windows 11, Node 24, MSVC host, Windows SDK, WebView2, desktop checks
```

Sign out and in after the bootstrap so the tools are on `PATH`. Explorer acceptance is selection + Space only:
select exactly one local `.md` file in Explorer and press Space; record the structured evidence log described in
`Tests/acceptance/evidence/SCHEMA.md`.

## ci-linux-x64 (Ubuntu 24.04 physical desktop & CI host)

On the physical Ubuntu 24.04 LTS x86_64 host (configured locally via `FM_CI_HOST` / `FM_CI_USER` in `.envrc`),
clone FastMD from your development remote, then:

```bash
Scripts/bootstrap_ubuntu_2404.sh   # GTK/WebKit/Tauri build dependencies, Nautilus, Rust stable, Node 24, npm deps
Scripts/verify_ubuntu.sh           # in GNOME Wayland, then again in "Ubuntu on Xorg"
```

Nautilus acceptance is selection + Space only, recorded once per session type (Wayland and X11).

## Daily routine

1. On each physical machine (`mac-host`, `win-host-x64`, `ci-linux-x64`), fetch and fast-forward from the development remote.
2. Run `Scripts/run_local_checks.sh` (or `--ci`) before integrating.
3. Build the cells you touched with `Scripts/build_matrix.sh --cell <id>`; host acceptance evidence goes to
   `Tests/acceptance/evidence/` as structured text logs, never screenshots.
