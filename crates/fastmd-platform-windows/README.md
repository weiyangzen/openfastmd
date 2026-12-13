# `fastmd-platform-windows`

Windows 11 + Explorer `TriggerSource` adapter for FastMD.

## Trigger & Cache Design

- **Atomic selection cache (`ExplorerSelectionCache`)**: updated asynchronously on a dedicated STA Shell/WinEvent thread (`EVENT_SYSTEM_FOREGROUND`, `EVENT_OBJECT_FOCUS`, `EVENT_OBJECT_SELECTION*` + `IShellWindows` / `IFolderView` / `IShellItemArray`) with **zero file reads**.
- **Low-level keyboard hook (`WH_KEYBOARD_LL`)**: runs on a dedicated message-loop thread and reads **only** lock-free atomic cache state (`AtomicU64`) plus wait-free SPSC event signaling. Zero COM, filesystem, or WebView work executes inside the hook callback.
- **Fail-open Space gating**: `Space` passes untouched whenever the foreground window is not Explorer (`CabinetWClass` / `ExploreWClass`), focus is in an editable control, the selection is not a single regular `.md` file, cache state is unknown, an elevated/UIPI-protected window cannot be queried, modifiers/auto-repeat are active, or another FastMD edition holds the `Local\fastmd.trigger.v1` mutex.

## Verification

```bash
cargo test --offline -p fastmd-platform-windows
```
