# FastMD macOS Host Shell

This directory contains the macOS Swift/AppKit host (`apps/macos`) paired with the shared offline `WebBundle` (`ui/dist`).

## Responsibilities

- **Frozen Finder Select -> Space trigger kernel**: menu-bar status item, global `Space` key monitor, Finder AppleEvents single-file resolver, preview lifecycle coordinator, document validation/atomic write policy, and document-confined `LocalAssetSchemeHandler` (`fastmd-local://`).
- **Bundled offline UI shell**: `WebBundleSchemeHandler` (`fastmd-shell://`) serves `Contents/Resources/WebBundle` strictly from disk with offline CSP fallback.
- **Typed `HostBridge` (`Sources/FastMD/HostBridge/`)**: document open/load/save + `(mtimeMs, byteSize)` conflict checks, `applyDiagramPatch`, edition-scoped `appData`, host-only real paths with redacted `recentLedger`, and cross-edition `TriggerMutex` (`fastmd.trigger.v1.lock`).

## Build Configurations & Local Install

- `Scripts/generate_xcodeproj.rb` derives `OpenDebug`/`OpenRelease` (`io.github.weiyangzen.openfastmd.mac`, display name `OpenFastMD`) and `ClosedDebug`/`ClosedRelease` (`ai.zenkit.fastmd.mac`, display name `FastMD`) from `VERSION` and `release/identity.json`.
- Unit tests and probes: `swift test --package-path apps/macos`
- Local signed install: `Scripts/install_macos_local.sh --edition open`
