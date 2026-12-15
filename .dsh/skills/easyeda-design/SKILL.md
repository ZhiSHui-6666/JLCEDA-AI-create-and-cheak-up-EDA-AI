---
name: easyeda-design
description: 嘉立创 EDA 官方 CLI 设计总入口。按任务选择工程学习、经验检索、原理图和 PCB 专项，维护证据和阶段验收。
---

# EasyEDA 设计流程 · 2.3

PCB 任务先看 [pcb-drawing](../pcb-drawing/SKILL.md)。新板无指定层数先试双层，落板后逐项核实实际叠层。默认禁止整板自动布线，包括导入整板结果。布局确认前先看[装配与布线检查](../../../docs/pcb-quality.md)，按模块检查三维干涉、丝印和可布空间。布局确认后仍需逐网规划，禁止普通贴片焊盘内下孔。

原理图任务先进入 [schematic-drawing](../schematic-drawing/SKILL.md)。在 DSH V4.1 Flash 中每轮只处理一个功能块，先读命令摘要。冻结逐脚意图和选型记录，按主链与支路试排。检查同组重描、网名压线与导出图差异，禁止同区信号逐脚挂网标，器件标准化冲突须解决后再交付。已有方案先回读并局部修复，避免整页反复重画。

只学习本地实例或检索资料时直接进入 [easyeda-learn](../easyeda-learn/SKILL.md)。设计任务先查[案例](../../knowledge/INDEX.md)与[记忆](../../memory/INDEX.md)，再按当前阶段只读一个专项。先记录检索的 dataset、synthetic 和 matches。演示库零命中只能说明该演示未收录。资料库缺失时按项目手册和已有拓扑继续，记录缺少的参考。

1. 确定供电、接口、机械、装配和器件条件，记录用户确认的约束。用户未给出具体电源需求时，按输入和负载优先选用匹配的[默认电源模块](library/modules/README.md#默认电源模块)。
2. 通过官方 CLI 会话确认工程和活动文档。抓取元件、引脚、网络与几何原始状态。
3. 先形成设计意图和参数化方案，做样本验证后分批执行。改后按 ID、坐标和网表回读。
4. 按 [验收流程](../../../docs/workflow.md) 记录缺测、自动结果、人工证据和下一阶段入口。

| 工作 | 技能 |
|---|---|
| 案例学习与版本比对 | [easyeda-learn](../easyeda-learn/SKILL.md) |
| 快照、分批执行与恢复 | [eda-execution](../eda-execution/SKILL.md) |
| 建项目资料 | [project-init](../project-init/SKILL.md) |
| 电路拓扑与脚位 | [circuit-design](../circuit-design/SKILL.md) |
| 立创库选品 | [component-selecting](../component-selecting/SKILL.md) |
| 原理图生成与验证 | [schematic-drawing](../schematic-drawing/SKILL.md) |
| 原理图版式与试排 | [schematic-layout-patterns](../schematic-layout-patterns/SKILL.md)、[schematic-placement](../schematic-placement/SKILL.md) |
| 主链、反馈与网标控制 | [schematic-routing](../schematic-routing/SKILL.md) |
| 原理图评分与视觉检查 | [schematic-scoring](../schematic-scoring/SKILL.md)、[schematic-visual-check](../schematic-visual-check/SKILL.md) |
| 原理图局部修改与偏好 | [schematic-repair](../schematic-repair/SKILL.md)、[schematic-memory](../schematic-memory/SKILL.md) |
| 原理图专项审查 | [check-schematic](../check-schematic/SKILL.md) |
| PCB 布局、布线、铺铜 | [pcb-drawing](../pcb-drawing/SKILL.md) |
| PCB 局部布局和布线参考 | [pcb-layout-patterns](../pcb-layout-patterns/SKILL.md) |
| PCB 试排与确认 | [pcb-placement](../pcb-placement/SKILL.md) |
| PCB 局部寻路与优化 | [pcb-routing](../pcb-routing/SKILL.md)、[pcb-repair](../pcb-repair/SKILL.md) |
| PCB 铺铜与回流 | [pcb-pouring](../pcb-pouring/SKILL.md) |
| PCB 打样前十二类审查 | [check-pcb](../check-pcb/SKILL.md) |
| 生产文件与物料交付 | [release](../release/SKILL.md) |
| CLI、MCP、API 签名 | [easyeda-api](../easyeda-api/SKILL.md) |

布局确认后进入布线。原理图审查通过并取得确认后进 PCB。生产包以 `fab-ready`、版本锁定和独立复核为入口。
