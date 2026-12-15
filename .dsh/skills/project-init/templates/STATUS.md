# STATUS — <项目名>

> 项目级 live dashboard。**append-only**：只加不删，回退也留历史。
> 每个 phase 转场由 AI 更新对应行 + append change log。

## 阶段进度

| Phase | 内容 | 状态 | 完成日期 | 关键 artifact |
|---|---|---|---|---|
| 0 | project-init 骨架 | ⛔ | | 决策快照.md / STATUS.md |
| 1 | 引脚分类表 + 排针分配 | ⛔ | | BLUEPRINT.md |
| 2 | 选型与逐位号器件冻结 | ⛔ | | _artifacts/component_selecting/ |
| 3 | 原理图生成与验证 | ⛔ | | 模块版式号、库来源与命中数、主链与支路、线段与 SVG 比对、压线及重描、网标及选型冲突、锁定项、试排与修复差异、逐脚网表、自动检查和视觉证据 |
| 3.5 | 审图八类 | ⛔ | | 审图报告.md |
| 4.1 | PCB 布局 | ⛔ | | 模型干涉、丝印开窗、模块范围、关键脚对、五项层数、启用层与用层、双轮读回、展示、用户确认 |
| 4.2 | PCB 布线和修复 | ⛔ | | 孔位与工艺例外、换层与绕行复核、布线方式及授权范围、队列、局部网表及剩余飞线 |
| 4.3 | PCB 铺铜和收尾 | ⛔ | | 重算、回流、整板自动检查、保存重开 |
| 4.5 | 打样前十二类审查 | ⛔ | | 审查报告 |
| 5 | 出货 release 包 | ⛔ | | release/<日期>/ |

状态图例：⛔ 未开始 / 🟡 进行中 / ✅ 完成 / ⚠ stale（上游变更）/ 🔄 重做中

## 当前 blocker
- <等谁回复 / 等什么 artifact>

## artifact 索引
- 决策快照：`决策快照.md`
- 引脚表：`BLUEPRINT.md`
- 审图报告：`审图报告.md`
- 出货包：`release/<日期>/release.zip`

## Change log（append-only）

```
YYYY-MM-DD  Phase <n>  <做了什么>  → <状态变化>
YYYY-MM-DD  Phase <n>  回退：<原因>  → 旧行保留，下游 ✅ 改 ⚠ stale
```

## 回退 cheat sheet
1. 回退某 phase：旧行保留，append 一行 `🔄 redoing`，其下游所有 ✅ 改 ⚠
2. 重新通过后再改回 ✅（不删除中间的历史行）
3. 决策变更必须同时更新 `决策快照.md`（static）与本文件 change log
