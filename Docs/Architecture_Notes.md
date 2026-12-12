# FastMD macOS Architecture Notes

Updated: 2026-08-03

## Runtime shape

FastMD is a macOS accessory app with a menu-bar status item. Its Finder runtime has one invocation path: press unmodified Space while Finder targets exactly one selected local `.md` file.

1. `AppDelegate` starts `FinderPreviewCoordinator` after Accessibility trust is available.
2. `FinderSelectionResolver` observes Finder activation and AX selection/focus notifications.
3. Every relevant notification immediately stores `.unknown`, so Space falls through while the 50 ms coalesced AppleScript query is pending.
4. The query accepts exactly one Finder selection. Zero selections, multiple selections, non-`.md` items, directories, and failed queries never become previewable.
5. `SpaceKeyMonitor` runs its CG event tap on a dedicated thread. It performs no AX, AppleScript, file, or WebKit work in the callback.
6. A valid Space event carries the exact immutable selection snapshot to `FinderPreviewCoordinator`; a generation check rejects callbacks made stale by a newer Finder event.
7. Only then does `PreviewPanelController` read the selected file and render it. Selection changes never read or pre-render Markdown.

Escape is intercepted only while a FastMD preview is visible. Modifier shortcuts, autorepeat, Finder text editing, non-Markdown selections, and ambiguous selections fail open to Finder/Quick Look.

## Document and web boundaries

- `MarkdownDocumentPolicy` accepts local regular `.md` files, valid UTF-8, and at most 8 MiB.
- Symlinks are resolved before validation and access.
- Saves revalidate the original modification-date/size fingerprint to avoid overwriting an external change.
- Raw Markdown HTML is disabled. Mermaid uses strict security mode.
- The shell declares a CSP and cannot connect to the network or create frames/objects/forms.
- WKWebView may read only its shell cache directory. Relative document assets use `fastmd-local://document/`, whose handler canonicalizes every path and confines it to the active document directory.
- Activated links allow local regular files, `http`, `https`, and `mailto`; other schemes are rejected.

## Structure and follow-up

The trigger path is separated into selection resolution, event interception, coordination, document policy, local asset policy, preview hosting, and rendering. The largest remaining maintainability issue is `PreviewPanelController`/`MarkdownRenderer`: window layout, navigation, editing, and a large embedded HTML/CSS/JS shell should eventually move into smaller native services and bundled static resources. This is a structural follow-up, not a trigger correctness gap.
