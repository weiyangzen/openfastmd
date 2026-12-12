# FastMD macOS Performance, Security, and Structure Audit

Date: 2026-08-03  
Scope: `apps/macos`, its generated Xcode project, macOS manual-check tooling, and current runtime documentation.

## Executive result

The macOS runtime is now Space-only and exact-selection-only. It contains no screenshot, screen-capture, OCR, pointer hit-test, hover timer, or hover-trigger path. A Markdown document is not read or rendered merely because Finder selection or the mouse changes; the first document access occurs after a valid Space event for exactly one selected local `.md` file.

The former AX snapshot script, Finder AX snapshot fixtures, screenshot evidence directory, `HoverMonitorService`, `FinderItemResolver`, hover preferences, and hover coordinator were removed. PNG files under `Docs/zenlayout/phase2/` remain because they are static cross-platform design references; they are not produced or consumed by the macOS runtime.

## Trigger correctness

### Implemented

- Finder AppleScript requires `count of selection` to equal one and resolves only `item 1`.
- Zero/multiple selections use `.ambiguousSelection` and pass Space through to Finder/Quick Look.
- A query failure uses `.unknown`, also fail-open.
- AX/workspace/input events invalidate the cached selection before the debounced query runs.
- Finder mouse-down and non-preview keyboard input also invalidate the snapshot immediately, covering Finder views that may omit an AX selection notification.
- `SpaceKeyMonitor` passes the exact immutable snapshot read by the event callback to the coordinator.
- The coordinator compares snapshot generations before opening, so a queued Space callback cannot render a superseded file.
- Finder rename/search/path editing, modifier shortcuts, autorepeat, non-Finder targets, and non-Markdown selections remain Finder-owned.
- Selection changes may close an unpinned preview but never call document loading or rendering.

### Residual platform limit

Finder selection resolution uses a coalesced AppleScript query after notifications. During uncertainty FastMD deliberately falls through to Quick Look. This prioritizes never rendering the wrong file over intercepting every very-fast Space press.

## Security changes

### Implemented

1. **Local document policy**
   - local file URL and `.md` extension only;
   - symlink canonicalization;
   - regular-file validation;
   - 8 MiB hard limit before and during bounded reading;
   - strict UTF-8 decoding;
   - modification-date/size fingerprint conflict check before inline save;
   - maximum save size.

2. **WebView file access**
   - removed `allowingReadAccessTo: /` and root-directory fallback base URL;
   - shell may read only its cache directory;
   - relative document assets use `fastmd-local://document/`;
   - custom scheme canonicalizes paths, prevents directory traversal, restricts requests to the current document directory, serves regular files only, and caps one asset at 64 MiB.

3. **Untrusted Markdown**
   - Markdown-it raw HTML disabled (`html: false`);
   - Mermaid strict security mode;
   - CSP denies connections, frames, objects, forms, and remote document subresources;
   - bridge messages are accepted only from the trusted Markdown shell;
   - a non-persistent WebKit data store limits retained browsing data.

4. **Navigation and network**
   - activated schemes are limited to local regular files, `http`, `https`, and `mailto`;
   - other custom schemes are logged and rejected;
   - remote `.md` is no longer downloaded as trusted Markdown by native code; explicit web links use the external child WebView;
   - non-link navigations are constrained to the current shell or HTTP(S) external mode.

5. **Diagnostics**
   - `runtime.log` rotates near 5 MiB and keeps one previous file.

### Accepted trade-offs

- Raw embedded HTML such as `<details>`/`<video>` is now displayed as source text. Markdown-native images, links, code, math, Mermaid, and relative local assets remain supported.
- CSP currently needs inline/eval script allowances because the vendored libraries and application shell are embedded into one generated HTML document. Moving the shell to bundled static JS/CSS can remove those allowances.
- Local relative asset containment is directory-wide. A stricter future policy could allow only paths actually referenced by parsed Markdown and selected media types.

## Performance changes and findings

### Implemented

- Deleted 882 lines of compiled, unreachable hover monitor/resolver code plus obsolete preference/coordinator code.
- Removed selection-change document warmup: browsing Finder no longer performs Markdown file I/O or creates cached document snapshots.
- Kept the event tap on a dedicated thread; callback work remains locks, event fields, and main-queue dispatch only.
- Kept 50 ms resolver coalescing and request generations to discard stale AppleScript results.
- Limited vendor asset lookup to known app/package bundles and known vendor subdirectories instead of recursively walking every loaded bundle and framework.
- Kept a reusable WebView shell and bounded document/render caches for Space-opened documents.
- Bounded local documents, local assets, and runtime logs.

### Remaining optimization directions

1. Move `MarkdownRenderer`'s large HTML/CSS/JS Swift literal into versioned bundled resources. This should reduce Swift compile time, improve CSP, and make browser code independently lintable/testable.
2. Split `PreviewPanelController` into `PreviewWebViewHost`, `PreviewWindowLayout`, `PreviewNavigationPolicy`, and `DocumentEditService`. It still combines window layout, event monitors, WebKit lifecycle, navigation, child windows, and save UI.
3. Load Markdown off the main actor after Space and present a bounded loading state. The 8 MiB cap contains worst-case cost, but current first-open file I/O is synchronous.
4. Limit retained child WebViews/window depth. Each external link creates another WKWebView and can increase memory under long browsing chains.
5. Apply `will-change` only during transitions; leaving it on the render root can retain unnecessary compositor resources.
6. Add `os_signpost` metrics around selection query, document read, shell update, synchronous Markdown render, and first paint; establish p50/p95 targets on small/large fixtures.

## Code-structure result

The macOS trigger path is now named and divided by responsibility:

- `FinderSelectionResolver`: exact Finder selection state and invalidation;
- `SpaceKeyMonitor`: fail-open event interception;
- `FinderPreviewCoordinator`: event-bound toggle and lifecycle;
- `MarkdownDocumentPolicy`: local read/save validation;
- `PreviewDocumentStore`: bounded cache for documents already opened by Space;
- `LocalAssetSchemeHandler`: document-relative resource boundary;
- `PreviewPanelController`: window/WebKit/edit presentation;
- `MarkdownRenderer`: browser shell and Markdown behavior.

The highest-value structural follow-up is splitting the final two large files, not reintroducing speculative trigger abstractions.

## Verification gates

Automated gates cover strict selection classification, editing suppression, document type/regularity/UTF-8/size enforcement, save conflicts, local asset traversal, CSP/raw-HTML settings, rendering fixtures, cache invalidation, and panel geometry.

Run:

```bash
swift test --package-path apps/macos
Scripts/generate_xcodeproj.rb
xcodebuild -project apps/macos/FastMD.xcodeproj \
  -scheme FastMD \
  -configuration Debug \
  -destination 'platform=macOS,arch=arm64' \
  -derivedDataPath build/FastMD-DerivedData \
  test
```

Manual Finder behavior still requires the permissioned real-machine cases in `Docs/Manual_Test_Plan.md`; unit tests cannot prove Finder's live AX/Apple-event timing by themselves.

Verification on 2026-08-03:

- `swift test --package-path apps/macos`: 17/17 passed.
- Xcode macOS arm64 test with repository-local DerivedData: 17/17 passed (`TEST SUCCEEDED`).
- Shared UI Vitest: 44/44 passed after aligning raw-HTML/Mermaid policy.
- `git diff --check`, shell syntax, and Ruby generator syntax passed.
- Rust contract tests were not run because `cargo` is not installed in the current shell; source-contract references were updated to the Space/single-selection architecture.
