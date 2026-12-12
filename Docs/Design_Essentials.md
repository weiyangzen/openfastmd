# FastMD Design Essentials

Date: 2026-05-14

This report captures the design lessons from the current macOS FastMD reference implementation and turns them into cross-platform product constraints. The conclusion is intentionally strict: FastMD should stay a pure, low-friction reading and inline-editing layer over the host file manager. It should not become a document manager, dashboard, editor workspace, settings-heavy shell, or multi-panel productivity app.

## Conclusion

The macOS version teaches one central idea: FastMD is not a place the user goes to manage Markdown. It is a temporary surface that appears exactly where the Markdown file already is, lets the user read it immediately, lets them fix the source in place, and then disappears.

The correct product shape is therefore:

- a host status item or tray item for global monitoring only
- a floating preview panel anchored near the file-manager interaction
- content-first Markdown rendering
- inline editing as part of the rendered document
- minimal chrome for only the state the user needs while reading
- optional reading history as a small dropdown
- no project browser, no permanent side navigation, no editor toolbar, no save workflow, no command-heavy top bar

The current 48 cross-platform design set must be reduced against this reference. Most extra controls should be treated as design debt unless they are required for reading, inline editing, window pinning, host monitoring, or a compact reading-history dropdown.

## What The macOS Reference Actually Does

The macOS implementation is a menu-bar accessory app, not a full foreground document app. `FastMDApp` exposes an empty Settings scene, while `AppDelegate` sets the app activation policy to accessory, creates a simple `FastMD` menu-bar item, and starts `FinderPreviewCoordinator`.

The status menu contains only host-level controls:

- monitoring enabled
- Space-key trigger status
- request Accessibility permission
- open runtime log
- quit

That is the correct separation. Host-level toggles live in the system surface. Preview-level controls live in the preview panel. General app navigation does not exist.

The preview is an `NSPanel` backed by `WKWebView`. It is floating, nonactivating, joins all Spaces, keeps Finder as the frontmost application, and auto-dismisses when the user clicks outside unless the panel is pinned or editing is active. This makes FastMD feel like a Finder capability rather than another app competing with Finder.

The renderer uses a single narrow header:

- title
- width tier indicator: `← 1/4 →`
- background hint: `Tab`
- a native pin button overlaid at the top-right

That is already close to the maximum amount of persistent chrome FastMD should tolerate.

## Pure Mode

Pure mode means the UI is allowed to exist only when it directly serves the document.

The current macOS version embodies this in several concrete ways:

- no landing page
- no home screen
- no file list
- no project tree
- no document cards
- no tab strip
- no formatting toolbar
- no explicit save page
- no large settings panel in the reading surface
- no persistent navigation around the document

The surface is basically: render the Markdown, expose two reading adjustments, and get out of the way.

The cross-platform design should preserve this as a hard rule. If a control does not answer "read this file better", "keep this window around", "edit this exact content", or "return to something recently read", it probably does not belong in the default view.

## Reading Surface

The preview is designed around reading width, not around app layout. The width tiers are fixed at:

- `560`
- `960`
- `1440`
- `1920`

The app auto-selects the largest tier that fits the current screen when opening and then preserves the selected tier unless a screen cannot fit it. This is a strong design signal: the main layout unit is the reading measure, not the viewport, dashboard grid, or responsive app shell.

The default rendering is intentionally plain:

- pure white background
- pure black background via `Tab`
- serif body text for document reading
- system UI font for headings and controls
- subdued borders and muted metadata
- rich Markdown support without turning the UI into a showcase

The correct visual direction is quiet and utilitarian. The document should feel inspectable, not decorated.

## Interaction Model

The macOS reference has a small, memorable interaction set:

- select exactly one Finder Markdown file and press Space to toggle its preview
- Escape closes the preview
- Left and Right Arrow change width tier
- Tab toggles white/black background
- wheel, touchpad, Up Arrow, and Down Arrow scroll the preview
- double-click a rendered block to edit its original Markdown source
- click an external link to open a child FastMD window
- pin keeps a preview from auto-dismissing

Space is reserved for file-manager preview behavior. It must not become a preview paging shortcut. Page Up and Page Down are also intentionally avoided for preview paging in the current contract.

This interaction model is small enough for a user to learn by doing. Cross-platform designs should not add a toolbar version of every command. The shortcut and exact-selection model is the product.

## Inline Editing

The current macOS implementation proves the product thesis: documentation work should not require switching into a separate editor for small fixes.

At the moment, double-clicking a rendered block opens a textarea for that block's source lines, then `Cmd/Ctrl+S` or a Save button writes the full Markdown document back to the source file. While editing, auto-dismiss is blocked and preview-trigger replacement is suppressed.

The design direction should go one step cleaner:

- editing should feel like editing the content itself
- saving should feel implicit or inline, not like a separate workflow
- no large save bar, save page, review modal, or document-state panel
- cancellation/revert can remain available, but it should be secondary
- the source file remains the source of truth

The user's point is correct: direct inline editing is effectively the save model. The product should not present "save" as a large ceremony. If a platform needs an explicit commit affordance for safety, it should be minimal and local to the edited block, not promoted into global app chrome.

## Reading History

A reading history dropdown is the only optional expansion that fits the macOS reference.

It should be small, local, and utility-first:

- opened from the preview header or host status item
- shows recent Markdown files only
- selecting an item opens that preview
- no library view
- no document cards
- no tagging, folders, filters, or search-first archive UI by default
- no activity feed

History is useful because FastMD previews are transient. It should help the user recover a recent preview without turning FastMD into a file manager.

## Pinning And Link Layers

Pinning is a window-level behavior, not a global app mode.

The macOS implementation starts every preview unpinned. Outside click or host focus loss closes unpinned previews. Clicking an external `http` or `https` link opens a new FastMD child window and auto-pins the parent so the reading path is preserved. The child remains unpinned.

This is a good pattern because it supports link exploration without introducing tabs, breadcrumb navigation, or a browser-like frame. Cross-platform versions should copy this behavior before inventing heavier navigation structures.

## Performance Is Part Of The Design

The current renderer treats performance as a user-facing design property:

- the shared preview shell is prepared at startup, but document content is read only after Space
- rendered snapshots are cached
- the shared preview shell is reused
- large Markdown files can enter fast mode
- math and Mermaid enhancement can be deferred
- code highlighting is lazy
- visual effects are disabled during scroll, paging, and width transitions

This matters for design because any proposed UI that adds persistent panels, expensive live metadata, full-document sidebars, or multiple simultaneous previews has to justify its performance cost. FastMD's feeling depends on appearing instantly and staying lightweight.

## What To Remove From The 48 Designs

Remove or demote anything that makes FastMD feel like a separate writing app:

- dashboard layouts
- project/library sidebars
- document cards
- multiple view modes as first-class UI
- permanent editor/preview split
- large formatting toolbar
- save buttons in global chrome
- publish/export/share surfaces in the default view
- onboarding panels inside the product surface
- command palettes as visible primary UI
- settings pages embedded in the preview
- mobile-style bottom navigation for the desktop preview
- decorative hero, marketing, or empty-state pages

These are not wrong for a general Markdown app. They are wrong for FastMD's reference behavior.

## Cross-Platform Design Contract

Every platform should preserve the same behavioral spine:

- the host file manager remains the user's place
- FastMD appears as a temporary preview layer
- the preview opens near the file interaction when possible
- the document gets the visual priority
- width and theme are the only persistent reading controls
- inline edit happens in context
- edits write back to the same Markdown file
- unpinned previews auto-dismiss
- pinned previews survive outside clicks and host focus changes
- external links open as child layers, not as in-place navigation
- the tray/status item owns global monitoring
- reading history, if added, is compact and dropdown-shaped

Platform adaptation is allowed only where the host OS forces it. It should not become permission to invent a different product.

## Design North Star

FastMD should feel like Quick Look learned to render and repair Markdown.

The ideal first screen is not a screen. It is Finder, Explorer, or Files. The ideal FastMD UI is not a workspace. It is a precise reading surface that appears when the user needs it, lets them act directly on the Markdown, and then leaves.

That is the essence the 48 designs need to follow.

## Validation Notes

Source review covered the macOS AppKit/WKWebView implementation under `apps/macos/Sources/FastMD`, the macOS README, and the repository README.

Observed implementation anchors:

- `AppDelegate` configures an accessory menu-bar app and the host-level status menu.
- `FinderPreviewCoordinator` owns the Space toggle, exact event-bound selection, auto-dismiss, and editing suppression.
- `PreviewPanelController` owns the floating `NSPanel`, pinning, width tiers, background switching, child link panels, and disk writeback.
- `MarkdownRenderer` owns the preview shell, pure white/black modes, width indicator, Markdown rendering, performance deferral, and block-level inline editing.

Verification:

- `xcodebuild -project apps/macos/FastMD.xcodeproj -scheme FastMD -destination 'platform=macOS,arch=arm64' test` passed on 2026-05-14 with 10 Swift Testing tests passing.
- `swift test --package-path apps/macos` could not run because the local command-line Swift toolchain reports Swift tools `6.2.4`, while `apps/macos/Package.swift` requires Swift tools `6.3.0`.
