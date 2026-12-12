# FastMD macOS Manual Test Plan

Updated: 2026-12-09

## Preconditions

- macOS 14 or newer, Xcode/Swift toolchain, and Finder
- Built app includes `Contents/Resources/WebBundle/index.html` (`OpenRelease` or `ClosedRelease`)
- FastMD has Accessibility and Input Monitoring permissions
- Fixtures under `Tests/Fixtures/Markdown/`
- `bash verify/gates/fm/FM-D-01.sh` succeeds

## Core trigger cases (Select -> Space)

1. Launch FastMD and confirm the menu-bar item appears.
2. Select exactly one `basic.md` in Finder. Do not press Space; no preview window may open and no document read occurs.
3. Press unmodified Space. FastMD opens `basic.md` rendered via bundled `WebBundle`; press Space again and it closes.
4. Repeat with `cjk.md`; Chinese UTF-8 content and KaTeX/Mallard blocks render offline.
5. Select `not-markdown.txt` and press Space. FastMD yields to Finder Quick Look.
6. Clear Finder selection and press Space. FastMD yields cleanly.
7. Select two or more items, including a `.md` file, and press Space. FastMD does not pick an item and yields to Quick Look.
8. Select one `.md`, change selection, and press Space mid-transition. FastMD never previews the stale prior item.
9. Rename a file or focus Finder search/path text input and press Space. The text field receives the character.
10. With FastMD visible, press Escape. The preview closes; when hidden, Escape stays Finder-owned.

## Preview, bridge, and mutex safety cases

1. Load a relative image adjacent to the Markdown file; verify a `../` escape outside the document directory is blocked.
2. Preview Markdown with raw `<script>`, event-handler attributes, `<iframe>`, or `<object>`; verify text rendering under strict offline CSP.
3. Attempt to open a directory named `x.md`, invalid UTF-8, or a file over 8 MiB; verify graceful rejection.
4. Apply an inline edit or diagram patch, then modify the file externally and save again; verify atomic mtime/size conflict detection without overwriting external edits.
5. Verify recent-documents ledger and `appData` never expose raw home/absolute paths over the WebKit bridge.
6. Launch both open (`OpenFastMD`) and closed (`FastMD`) editions simultaneously; verify the second instance yields the Space trigger cleanly via `fastmd.trigger.v1.lock`.

Record redacted text/JSON notes under `Docs/Test_Logs/` or `Tests/acceptance/evidence/FM-D-01/`. Never include personal home paths or screenshots in repository evidence.
