# FastMD 黄金文档：Agent 拓扑与本地媒体

开源版与闭源版共用（FM-M-09）。本文覆盖 `canon/agent_topology_spec.md` 的 3 大族 7 类拓扑（第 7 类含 `petriNet` 与 `wiringDiagram` 两个关键字），
混排中文与 English 正文，并引用相对路径的本地媒体：

![发布流水线示意](media/pipeline.svg)

参见 [拓扑说明](./media/notes.txt)。下面每个围栏前的 `golden:` 注释供验收测试定位。

## 树状族

<!-- golden:topology:tree -->
```mallard
tree TD
  root "发布计划 Release Plan"
    spec "编写规范"
    impl "实现"
      core "核心 IR"
      render "参考渲染器"
    ship "发布"
  back render -> spec "规范回流"
```

<!-- golden:topology:behaviorTree -->
```mallard
behaviorTree TD
  root: seq "发布版本" [status=running]
    check: cond "全部门禁通过" [status=success]
    plan: fallback "获取产物" [status=success]
      cache: act "取已验证构建" [status=failure]
      build: act "干净编译" [status=success]
    gate: humanGate "所有者签字" [status=blocked_human, owner=human]
      push: act "推送公开标签" [status=idle]
```

<!-- golden:topology:searchTree -->
```mallard
searchTree TD
  mode: mcts
  collapsePruned: true
  s0 "根提示" [N=120, V=0.74, status=active]
    s1 "方案 A：单仓" [N=82, V=0.86, P=0.60, ucb=1.21, status=verified, pv=true]
      s1a "拆分规范与工作室" [N=54, V=0.91, status=verified, pv=true]
    s2 "方案 B：分叉" [N=38, V=0.32, P=0.40, status=pruned]
```

## 矩阵族

<!-- golden:topology:matrix -->
```mallard
matrix dsm
  order: topological
  axes: [spec, core, dialects, surfaces, hosts]
  sparse:
    (spec, core) = 1 "schema"
    (core, dialects) = 1 "ir"
    (core, surfaces) = 1 "port"
    (surfaces, hosts) = 1 "bundle"
    (hosts, core) = 0.5 "反馈" [flag=cycle_violation]
```

## 组合族

<!-- golden:topology:dag -->
```mallard
causalDag LR
  observed X "处理 Treatment"
  observed Y "结果 Outcome"
  observed Z "年龄 Age"
  Z --> X
  Z --> Y
  X --> Y
  do(X=1)
```

<!-- golden:topology:hypergraph -->
```mallard
hypergraph undirected
  vertex Alice "Alice"
  vertex Bob "Bob"
  vertex Planner "规划 Agent"
  hyperedge e1 "设计评审" { Alice, Bob, Planner }
  hyperedge e2 "结对" { Bob, Planner }
```

<!-- golden:topology:petriNet -->
```mallard
petriNet LR
  place p_queue "待审" [tokens=2]
  place p_done "完成" [tokens=0]
  transition t_approve "人工批准" [gate=human]
  p_queue --2--> t_approve
  t_approve --> p_done
```

<!-- golden:topology:wiringDiagram -->
```mallard
wiringDiagram LR
  box planner "规划器" (in prompt: Text) -> (out plan: PlanTree)
  box executor "执行器" (in input: PlanTree) -> (out result: Report)
  wire planner.plan -> executor.input
```

正文结束。下面的代码块不是图表围栏，任何实现都不得把它当作图表：

```js
const notADiagram = true;
```
