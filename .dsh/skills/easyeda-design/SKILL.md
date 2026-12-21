---
name: easyeda-design
description: 嘉立创 EDA 官方 CLI 设计总入口。按任务选择工程学习、经验检索、原理图和 PCB 专项，维护证据和阶段验收。
---

# EasyEDA 设计流程 · 4.1

按[设计原则](../../../CONSTITUTION.md)处理授权和局部失败。已有原理图转 PCB 直接走[同工程入口](../../../docs/release-4.1.md#同工程画板)。续画只读当前阶段、已确认范围和最新项目状态。只查用户指定资料和模块库。无须定位历史工程。

多层、球阵和高速 PCB 走[本地引擎](../../../docs/route-engine.md)，复用同版账本。一个局部受阻时，先看 [恢复方法](../../../docs/release-4.1.md#局部恢复)，优先执行不依赖它的工作。已明确授权的同范围操作无需反复请示。输出只列进展、待办、缺测和需要用户决定的事项。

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
| 标题栏与版面面积 | [schematic-page](../schematic-page/SKILL.md) |
| 多层通道与高速组 | [pcb-route-planning](../pcb-route-planning/SKILL.md)、[pcb-high-speed](../pcb-high-speed/SKILL.md) |
| 局部返工与范围冻结 | [design-change-control](../design-change-control/SKILL.md) |
| 电源、散热与采样 | [pcb-thermal](../pcb-thermal/SKILL.md) |
| PCB 布局、布线、铺铜 | [pcb-drawing](../pcb-drawing/SKILL.md) |
| PCB 局部布局和布线参考 | [pcb-layout-patterns](../pcb-layout-patterns/SKILL.md) |
| PCB 试排与确认 | [pcb-placement](../pcb-placement/SKILL.md) |
| PCB 局部寻路与优化 | [pcb-routing](../pcb-routing/SKILL.md)、[pcb-repair](../pcb-repair/SKILL.md) |
| PCB 铺铜与回流 | [pcb-pouring](../pcb-pouring/SKILL.md) |
| PCB 打样前十二类审查 | [check-pcb](../check-pcb/SKILL.md) |
| 生产文件与物料交付 | [release](../release/SKILL.md) |
| CLI、MCP、API 签名 | [easyeda-api](../easyeda-api/SKILL.md) |

按本轮确认范围推进 PCB。生产包以 `fab-ready`、版本锁定和独立复核为入口。
