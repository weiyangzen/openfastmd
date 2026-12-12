# FastMD Mobile Sample

Read-only offline Markdown preview with native typography and sandboxed diagram views.

- **Native blocks**: headings, lists, task items, tables, and code fences
- _Offline diagrams_: `mermaid` and `mallard` fences render with zero network requests

- [x] Document Picker (`UTType.plainText` / `.md`)
- [x] System Open In & Share URL handoff
- [x] Zero-network `WKWebView` diagram bridge

| Capability | Status | Mode |
|---|---|---|
| Native Markdown | Enabled | Read-only |
| Diagram Bridge | Offline | `WebBundle` / fallback |
| Network Requests | Blocked | `0` |

```mermaid
---
title: Mobile Reader Flow
mallard:
  view: split
  canvas:
    nodes: { picker: [80, 60], reader: [280, 60] }
---
flowchart LR
  picker[Document Picker] --> reader[Native Reader]
  reader --> diagram[Offline Diagram Bridge]
```

```mallard
tree TD
  root "Release Plan"
    spec "Core Parser"
    impl "Mobile Host"
      ios "iOS Reader"
      bridge "Offline WebView"
    ship "Verify Zero Network"
```

```swift
let posture = IOSReleaseSecurityPosture(
    appTransportSecurityAllowsArbitraryLoads: false,
    privacyManifestTracksUsers: false
)
```
