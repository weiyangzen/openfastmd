# FastMD iOS

iOS host library and `WKWebView` diagram sub-shell bridge (`FM-B-01`).

## Architecture

- `ios/Sources/FastMDMobileCore/`: native Swift Markdown rendering, document entry/security-scoped I/O, reader state & search, source/block editing, unified `mermaid` + `mallard` fence extraction preserving `mallard:` YAML header metadata (`DiagramFenceCodec`), shared wire-format codec (`WireFormatCodec`), and offline `WKWebView` read-only diagram bridge (`DiagramBridgeWebViewController`, `DiagramOfflineShellPolicy`, zero network requests).
- `packages/endpoints/mobile/ios/`: `@fastmd/mobile-ios` TypeScript descriptors and `ios-wkwebview` bridge adapter built on `@fastmd/diagram-port` (`OFFLINE_CSP`, `pinchZoom`, `treeFold`, `dualViewToggle`).

## Verification

Run from the repository root or `ios/`:

```bash
swift test --package-path ios
swift test --package-path ios --filter FastMDMobileCoreTests.ProbeTests
npm test --workspace packages/endpoints/mobile/ios
```

Simulator build check:

```bash
swift build --package-path ios \
  --sdk "$(xcrun --sdk iphonesimulator --show-sdk-path)" \
  --triple arm64-apple-ios14.0-simulator
```
