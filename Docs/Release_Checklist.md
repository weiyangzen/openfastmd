# FastMD Release Checklist

This checklist is the release bar for every FastMD build. A box is only checked against real results: a green
command run on the release commit, or a structured evidence log recorded on a real host. Screenshots and screen
recordings are never evidence and are never committed to the repository.

## 1. Version and Identity

- [ ] `VERSION` holds the release version; every artifact reports exactly this version.
- [ ] `release/identity.json` matches the app name and identifiers baked into each artifact.
- [ ] `release/matrix.json` lists every cell that ships in this release, with its runner and verification level.

## 2. Build and Test Gate

Run on the release commit from a clean checkout:

- [ ] `swift test` in `apps/macos` is green.
- [ ] `npm --prefix ui test` is green.
- [ ] `cargo test` for the Rust workspace is green.
- [ ] `bash verify/keep/check_kernel.sh` exits 0 (macOS trigger and security kernel unchanged).
- [ ] `bash Tests/acceptance/run.sh --all` exits 0 (acceptance journeys).
- [ ] Every artifact in `release/matrix.json` builds from the clean checkout on its runner.

Runners are referred to by logical name only: `mac-host` (physical Apple Silicon macOS host: macOS, iOS, Android),
`win-host-x64` (physical Windows 11 x64 host: Windows x64 native build/acceptance and Windows arm64 cross-compile),
and `ci-linux-x64` (physical x86_64 Ubuntu 24.04 Linux host and local CI runner: Ubuntu amd64 native build/GNOME
Wayland & X11 acceptance, Ubuntu arm64 cross-compile, Web static sites). Host addresses and login accounts come from
environment variables and never appear in the repository, in logs or in release notes.

## 3. Desktop Trigger Gate (select, then Space)

FastMD takes over the Space key only when all of the following hold at the same time:

1. The host file manager is frontmost: Finder (macOS), Explorer (Windows 11) or GNOME Files (Ubuntu 24.04).
2. Exactly one item is selected, and it is a regular local `.md` file.
3. The key is a plain Space press (no modifiers, not an auto-repeat).
4. The file manager is not editing text (rename field, search box, path bar).

On each desktop host (macOS Finder; Windows 11 Explorer; Ubuntu 24.04 GNOME Files in both a Wayland and an X11
session), check:

- [ ] Select exactly one local `.md` file and press Space: the FastMD preview opens.
- [ ] Press Space again: the unpinned preview closes.
- [ ] With the preview visible, press `Esc`: the preview closes. With no preview visible, `Esc` reaches the file
      manager unchanged.
- [ ] Zero selection + Space: the key is passed through to the system (macOS Quick Look, Ubuntu sushi, Windows
      default behaviour).
- [ ] Multiple selection + Space: passed through to the system.
- [ ] One non-Markdown file or a folder + Space: passed through to the system.
- [ ] Space while renaming or typing in the search box or path bar: passed through to the file manager.
- [ ] Changing the selection never reads, indexes or renders a file; the first file read happens only after a valid
      Space.
- [ ] With the other FastMD edition already running, the second one installs no trigger, keeps only the fallback
      entry points and tells the user.
- [ ] Fallback entry points work on every desktop host: file association / "Open with" / a path argument on the
      command line.

If the GNOME Files previewer takeover cannot be verified on Ubuntu, the Ubuntu cell ships with the "Open with"
trigger instead; that downgrade is marked `trigger: open-with` in `release/matrix.json` and needs the owner's
sign-off. A Windows keyboard hook that cannot see elevated windows passes the key through; that is not a failure.

## 4. Evidence Logs

- [ ] Each desktop host run above is recorded as a structured text log under `Tests/acceptance/evidence/<ITEM>/`
      using the format in `Tests/acceptance/evidence/SCHEMA.md` (host version, session type, per-scenario
      `pass` / `released` / `fail` with an observation).
- [ ] `python3 Tests/acceptance/evidence/validate.py <log>` exits 0 for every log.
- [ ] Logs contain no personal home paths, no private network addresses and no image or recording references.

## 5. Mobile and Web Gate

- [ ] iOS: the app opens the golden document in the iPhone simulator and renders it offline.
- [ ] Android: the app opens the golden document on API 27 and API 35 emulators and renders it offline.
- [ ] Web: the static site opens a file chosen with the file picker or by drag and drop and renders it offline.
- [ ] No network request is made while rendering on any of the above.

## 6. Release Sign-off

- [ ] All boxes above are checked against the same release commit.
- [ ] Release notes describe the shipped behaviour and the verification level of every cell that is below the level
      required by `release/matrix.json`.
- [ ] The repository holds no screenshots, recordings, personal paths or host addresses
      (`tools/fm_gates/guards/head_leak_scan .` reports zero findings).
