# FastMD 黄金文档：Mermaid 全图种

开源版与闭源版共用的黄金文档（FM-M-09）。第一个围栏是 J-01 共享语法超集；其后 30 个围栏逐一覆盖 pin 版本
`mermaid@11.14.0` 的 30 个上游图种标识，样例原样取自 `mallard/conformance/mermaid/<id>/accept/`（MIT）。
每个围栏前的 HTML 注释 `golden:<标记>` 供验收测试定位，渲染时不可见。

<!-- golden:j01-superset -->
```mermaid
---
title: Agent Plan
config:
  layout: elk
mallard:
  view: split
  canvas:
    nodes: { plan: [120, 80], gate: [420, 80] }
---
%%{init: {"flowchart": {"curve": "linear"}}}%%
flowchart LR
  accTitle: Release pipeline
  accDescr: Plan, build and publish with a human gate
  %% top-level comment survives the round trip
  subgraph outer [Outer Stage]
    direction TB
    subgraph inner [Inner Stage]
      direction LR
      plan[Draft Plan] e1@--> gate{Human Gate}
    end
    db@{ shape: cyl, label: "Artifact Store" }
  end
  gate -->|approve| ship["`**Ship** _it_`"]
  gate ~~~ db
  ship --o archive((Archive))
  classDef warn fill:#f96,stroke:#333
  class gate warn
  ship:::warn
  style archive stroke:#00f
  linkStyle 1 stroke:#f00
  click plan "https://example.com/plan" "Open plan"
```

<!-- golden:mermaid:architecture source=mermaid/architecture/accept/001.mmd -->
```mermaid
architecture-beta
    group api(cloud)[API]

    service db(database)[Database] in api
    service disk1(disk)[Storage] in api
    service disk2(disk)[Storage] in api
    service server(server)[Server] in api

    db:L -- R:server
    disk1:T -- B:server
    disk2:T -- B:db
```

<!-- golden:mermaid:block source=mermaid/block/accept/007.mmd -->
```mermaid
block
  block
    columns 1
    a["A label"] b c d
  end
```

<!-- golden:mermaid:c4 source=mermaid/c4/accept/011.mmd -->
```mermaid
C4Component
title Component diagram for Internet Banking System - API Application

Container(spa, "Single Page Application", "javascript and angular", "Provides all the internet banking functionality to customers via their web browser.")

Container_Boundary(api, "API Application") {
  Component(sign, "Sign In Controller", "MVC Rest Controller", "Allows users to sign in to the internet banking system")
}

Rel_Back(spa, sign, "Uses", "JSON/HTTPS")
UpdateRelStyle(spa, sign, $offsetY="-40")
```

<!-- golden:mermaid:class source=mermaid/class/accept/008.mmd -->
```mermaid
classDiagram
class BankAccount
BankAccount : +String owner
BankAccount : +BigDecimal balance
BankAccount : +deposit(amount)
BankAccount : +withdrawal(amount)
```

<!-- golden:mermaid:classDiagram source=mermaid/classDiagram/accept/008.mmd -->
```mermaid
classDiagram-v2
  class Class10~T~ {
    int[] id
    test(int[] ids) bool
    testArray() bool[]
  }
```

<!-- golden:mermaid:er source=mermaid/er/accept/001.mmd -->
```mermaid
erDiagram
   accTitle: My Entity Relationship Diagram
   accDescr: My Entity Relationship Diagram Description

 CUSTOMER ||--o{ ORDER : places
 ORDER ||--|{ LINE-ITEM : contains
 CUSTOMER }|..|{ DELIVERY-ADDRESS : uses
```

<!-- golden:mermaid:flowchart source=mermaid/flowchart/accept/010.mmd -->
```mermaid
---
config:
  theme: 'forest'
---
  graph TD
    a --> b
```

<!-- golden:mermaid:flowchart-v2 source=mermaid/flowchart-v2/accept/009.mmd -->
```mermaid
---
title: Node
---
flowchart LR
    id
```

<!-- golden:mermaid:gantt source=mermaid/gantt/accept/006.mmd -->
```mermaid
gantt
    apple :a, 2017-07-20, 1w
    banana :crit, b, 2017-07-23, 1d
    cherry :active, c, after b a, 1d
    kiwi   :d, 2017-07-20, until b c
```

<!-- golden:mermaid:gitGraph source=mermaid/gitGraph/accept/006.mmd -->
```mermaid
gitGraph
   commit
   commit
   commit
```

<!-- golden:mermaid:info source=mermaid/info/accept/001.mmd -->
```mermaid
info
```

<!-- golden:mermaid:ishikawa source=mermaid/ishikawa/accept/008.mmd -->
```mermaid
ishikawa-beta
    Blurry Photo
        Process
            Out of focus
        User
            Shaky hands
```

<!-- golden:mermaid:journey source=mermaid/journey/accept/006.mmd -->
```mermaid
journey
title E-Commerce
section Order from website
  Add to cart: 5: Me
section Checkout from website
  Add payment details: 5: Me
```

<!-- golden:mermaid:kanban source=mermaid/kanban/accept/005.mmd -->
```mermaid
kanban
  id1[Todo]
    docs[Create Documentation]
  id2
    docs[Create Blog about the new diagram]
```

<!-- golden:mermaid:mindmap source=mermaid/mindmap/accept/005.mmd -->
```mermaid
mindmap
Root
    A
      B
      C
```

<!-- golden:mermaid:packet source=mermaid/packet/accept/011.mmd -->
```mermaid
packet
    title Packet diagram
    accTitle: Packet accTitle
    accDescr: Packet accDescription
    0-10: "test"
```

<!-- golden:mermaid:pie source=mermaid/pie/accept/006.mmd -->
```mermaid
pie title Default text position: Animal adoption
  accTitle: simple pie char demo
  accDescr: pie chart with 3 sections: dogs, cats, rats. Most are dogs.
  "Dogs": 386
  "Cats": 85
  "Rats": 15
```

<!-- golden:mermaid:quadrantChart source=mermaid/quadrantChart/accept/009.mmd -->
```mermaid
%%{init: {"quadrantChart": {"yAxisPosition": "right"}}}%%
quadrantChart
  title Reach and engagement of campaigns
  x-axis Low Reach --> High Reach
  y-axis Low Engagement --> High Engagement
  quadrant-1 We should expand
  quadrant-2 Need to promote
  quadrant-3 Re-evaluate
  quadrant-4 May be improved
```

<!-- golden:mermaid:radar source=mermaid/radar/accept/011.mmd -->
```mermaid
radar-beta
    ticks 10
    showLegend false
    graticule polygon
    min 1
    max 10
```

<!-- golden:mermaid:requirement source=mermaid/requirement/accept/003.mmd -->
```mermaid
requirementDiagram

requirement "__test_req__" {
    id: 1
    text: "*italicized text* **bold text**"
    risk: high
    verifymethod: test
}
```

<!-- golden:mermaid:sankey source=mermaid/sankey/accept/002.mmd -->
```mermaid
sankey

%% source,target,value
Electricity grid,Over generation / exports,104.453
Electricity grid,Heating and cooling - homes,113.726
Electricity grid,H2 conversion,27.14
```

<!-- golden:mermaid:sequence source=mermaid/sequence/accept/001.mmd -->
```mermaid
sequenceDiagram
   accTitle: My Sequence Diagram
   accDescr: My Sequence Diagram Description

   Alice->>John: Hello John, how are you?
   John-->>Alice: Great!
   Alice-)John: See you later!
```

<!-- golden:mermaid:state source=mermaid/state/accept/001.mmd -->
```mermaid
stateDiagram
   accTitle: My State Diagram
   accDescr: My State Diagram Description

    s1 --> s2
```

<!-- golden:mermaid:stateDiagram source=mermaid/stateDiagram/accept/011.mmd -->
```mermaid
stateDiagram-v2
    state if_state <<choice>>
    [*] --> IsPositive
    IsPositive --> if_state
    if_state --> False: if n < 0
    if_state --> True : if n >= 0
```

<!-- golden:mermaid:timeline source=mermaid/timeline/accept/002.mmd -->
```mermaid
timeline
    title History of Social Media Platform
    2002 : LinkedIn
    2004 : Facebook : Google
    2005 : YouTube
    2006 : Twitter
```

<!-- golden:mermaid:treemap source=mermaid/treemap/accept/012.mmd -->
```mermaid
treemap-beta
"Main Category"
    "This is a very long item name that should wrap to the next line when rendered in the treemap diagram": 50
    "Short item": 20
```

<!-- golden:mermaid:treeView source=mermaid/treeView/accept/012.mmd -->
```mermaid
treeView-beta
"Root"
    "Child1"
    "Child2"
        "Child3"
```

<!-- golden:mermaid:venn source=mermaid/venn/accept/006.mmd -->
```mermaid
venn-beta
  title Very Basic Venn Diagram
  set A
  set B
  union A,B["AB"]
```

<!-- golden:mermaid:wardley-beta source=mermaid/wardley-beta/accept/008.mmd -->
```mermaid
wardley-beta
title Custom Stages

evolution Unmodelled -> Divergent -> Convergent -> Modelled

component Raw Data [0.15, 0.20]
component Analysis [0.45, 0.50]
component Reports [0.75, 0.70]
```

<!-- golden:mermaid:xychart source=mermaid/xychart/accept/008.mmd -->
```mermaid
xychart horizontal
title "Basic xychart"
x-axis "this is x axis" [category1, "category 2", category3, category4]
y-axis yaxisText 10 --> 150
bar "sample bat" [52, 96, 35, 10]
line [23, 46, 75, 43]
```
