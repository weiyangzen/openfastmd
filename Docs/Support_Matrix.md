# FastMD Support Matrix

This matrix records the current Layer 1 support boundary for the repository as it exists today. It distinguishes between behavior that is implemented in code, behavior that is intentionally unsupported, and behavior that still needs real-world validation.

## Status Legend

- `Supported`: implemented and aligned with the current prototype path.
- `Implemented, needs validation`: code exists, but the repository does not yet contain manual test evidence for it.
- `Unsupported`: intentionally out of scope for the current prototype or not implemented yet.

## Core App Behavior

| Area | Status | Notes |
| --- | --- | --- |
| Menu bar app startup | Supported | `FastMDApp` launches through `AppDelegate`, sets activation policy to `.accessory`, and creates an `NSStatusItem`. |
| Accessibility-gated startup | Supported | Monitoring starts only if `AccessibilityPermissionManager.ensureTrusted(prompt: true)` succeeds. |
| Finder-only monitoring | Supported | Space interception requires Finder to be the event target. |
| Auto-hide when Finder loses focus | Supported | `FinderPreviewCoordinator` hides an unpinned preview when Finder is no longer active. |
| Exact single selection | Supported | Zero/multiple selections fail open to Finder; only one selected `.md` is accepted. |
| Space toggle | Supported | Unmodified, non-repeating Space opens/closes FastMD only for a valid snapshot. |
| Escape-to-dismiss | Supported | Escape is intercepted only while a FastMD preview is visible. |

## Finder Contexts

| Context | Status | Notes |
| --- | --- | --- |
| Finder list/icon/column/gallery selection | Implemented, needs validation | Resolution asks Finder for its exact `selection` and does not depend on pointer hit-test geometry. |
| Finder zero/multiple selection | Supported | FastMD returns control to Finder/Quick Look. |
| Finder text editing | Supported | Rename/search/path input suppresses preview interception. |

## File Resolution and File Types

| Case | Status | Notes |
| --- | --- | --- |
| Finder-selected path | Implemented, needs validation | Finder automation converts exactly one selected item to a POSIX path. |
| Local `.md` files | Supported | `.md` files are the only extension class explicitly allowed by the resolver. |
| Non-Markdown files | Supported | Files without the `.md` extension do not produce a preview. |
| `.markdown` extension | Unsupported | The current resolver only accepts `.md`. |
| Directories | Supported rejection | Selection classification and `MarkdownDocumentPolicy` require a regular file. |
| Finder aliases | Unsupported | There is no alias-specific resolution or safety handling yet. |
| Symlinked Markdown files | Supported | The document policy resolves symlinks before validation and access. |
| iCloud placeholders / not-yet-downloaded files | Unsupported | There is no download-state handling or retry path. |
| Deleted or moved files during preview | Unsupported | The preview layer fails closed by hiding the panel if file reads fail, but there is no dedicated recovery logic. |

## Content Loading and Rendering

| Area | Status | Notes |
| --- | --- | --- |
| UTF-8 Markdown loading | Supported | `MarkdownDocumentPolicy` performs a bounded read and strict UTF-8 decode. |
| Non-UTF-8 Markdown loading | Unsupported | No fallback decoder exists yet. |
| Headings | Supported | `MarkdownRenderer` renders ATX headings `#` through `######`. |
| Paragraphs | Supported | Non-empty lines render as paragraphs. |
| Inline code | Supported | Backtick-delimited inline spans render as `<code>`. |
| Fenced code blocks | Supported | Triple-backtick fences render as `<pre><code>`. |
| Blockquotes | Supported | Lines beginning with `>` render as blockquotes. |
| Unordered lists | Supported | `- ` and `* ` lines render as `<ul><li>`. |
| Ordered lists | Unsupported | No ordered-list parser exists yet. |
| Tables | Unsupported | No table parser exists yet. |
| Raw HTML | Supported rejection | Markdown-it runs with `html: false`; CSP and strict Mermaid mode add browser defense in depth. |

## Validation Status

- Automated Swift tests cover renderer behavior, exact-selection classification, document policy, local assets, save conflicts, and panel geometry.
- AX snapshots and screenshot evidence are no longer required artifacts because pointer-hover resolution was removed.
- Any row marked `Implemented, needs validation` should be treated as provisional until corresponding manual test notes are added under `Docs/Notes/` or a future test-log directory.

## Physical Host Compile/Test Baseline

| Environment | Status | Notes |
| --- | --- | --- |
| macOS physical host (`mac-host`) | Supported (T2 verified) | Native Swift universal app (`arm64` + `x86_64`) + `ui/` shell, Finder select→Space trigger (`Tests/acceptance/evidence/FM-D-01/`), writeback round-trip, iOS simulator (`iOS 27.0`), and Android API 27 / API 35 emulators all built and verified. |
| Windows 11 physical host (`win-host-x64`) | Supported (T2 verified) | Native Windows 11 Explorer select→Space trigger (`WH_KEYBOARD_LL` + Shell COM selection cache, `Tests/acceptance/evidence/FM-D-04/win32.json`), x64 & ARM64 NSIS installers, side-by-side Open/Closed coexistence, and J-08 canvas writeback verified directly on physical Windows 11 x64. |
| Ubuntu 24.04 Wayland physical host (`ci-linux-x64`) | Supported (T2 verified) | Native GNOME 46 Wayland Nautilus D-Bus previewer (`org.gnome.NautilusPreviewer` / `org.gnome.NautilusPreviewer2`, `Tests/acceptance/evidence/FM-D-05/wayland.json`), `.deb` packages (`amd64` + `arm64` cross), and J-08 canvas writeback verified directly on physical Ubuntu 24.04 LTS. |
| Ubuntu 24.04 X11 physical host (`ci-linux-x64`) | Supported (T2 verified) | Native GNOME 46 X11 Nautilus D-Bus previewer (`Tests/acceptance/evidence/FM-D-05/x11.json`), concurrent edition mutex handoff, and clean previewer restoration verified directly on physical Ubuntu 24.04 LTS. |
| Mobile & Static Web (`ios`, `android`, `web`) | Supported (T1/T2 verified) | Offline golden-document rendering with zero network sockets verified on iOS Simulator, Android API 27 & API 35 emulators (airplane mode), and headless Chromium (`Tests/acceptance/evidence/FM-M-04/`). |
| Cross-environment validation alignment | Complete | All 16 `ship` cells (`release/matrix.json`) and 16 journeys (`J-01..J-16`) pass structured text evidence validation under `Tests/acceptance/evidence/SCHEMA.md` with zero screenshots and zero VM emulation. |
