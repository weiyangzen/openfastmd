# FastMD 黄金文档：闭源元数据与联动画布

本文模拟闭源版写过的 `.md`：围栏顶部带 `mallard:` 头（风格、视图与画布坐标），源码里还有彩色 `classDef`。
开源版打开它必须零报错、渲染为纯黑白，并在修改其他段落后逐字节保留 `mallard:` 元数据（J-06）；
闭源版在画布上的编辑只写回对应围栏的 `mallard:` 头，不产生任何额外文件（J-08、J-09）。

<!-- golden:editable-paragraph -->
这一段是可编辑正文：验收测试会改写这一行，然后检查全部围栏逐字节不变。

<!-- golden:studio:flowchart -->
```mermaid
---
title: Agent Plan
mallard:
  style: { preset: "studio-sample-preset", background: "studio-sample-background" }
  view: "split"
  canvas:
    nodes: { plan: [120, 80], gate: [420, 80], ship: [720, 80] }
---
flowchart LR
  plan[Draft Plan] --> gate{Human Gate}
  gate -->|approve| ship[Ship]
  gate -->|reject| plan
  classDef hot fill:#f96,stroke:#c00,color:#036
  class gate hot
```

<!-- golden:studio:behaviorTree -->
```mallard
---
mallard:
  view: canvas
  canvas:
    nodes: { root: [40, 40], plan: [40, 160], gate: [320, 160] }
    collapsed: [plan]
---
behaviorTree TD
  root: seq "发布" [status=running]
    plan: fallback "获取产物" [status=success]
      cache: act "取缓存" [status=failure]
      build: act "编译" [status=success]
    gate: humanGate "所有者签字" [status=blocked_human]
      push: act "推送" [status=idle]
```

<!-- golden:studio:matrix -->
```mallard
---
mallard:
  view: split
  canvas:
    matrixOrder: [plan, gate, ship]
---
matrix adjacency
  axes: [plan, gate, ship]
  sparse:
    (plan, gate) = 1 "review"
    (gate, ship) = 1 "approve"
    (gate, plan) = 1 "reject"
```

文末段落：中文、English 与 `inline code` 混排，围栏之外的任何字节都不得被写回改动。
