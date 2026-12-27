---
name: easyeda-design
description: 嘉立创 EDA 官方 CLI 设计总入口。按任务选择工程学习、经验检索、原理图和 PCB 专项，维护证据和阶段验收。
---

# EasyEDA 设计流程 · 4.4.1

普通料由助手自主初选、查库、试样和复验。按 recovery 依次处理，失败写明原因再试下一料，查库暂缺保留原选。多项满足原要求时自行择优，独立项继续。已有设计先核等效与授权。只在确需改变用户要求、指定料或锁定成果时合并提问。

[4.4.1 立创库选型与换料](../../../docs/parts-3d.md)　先核电气与封装，再查模型绑定及元数据。普通料缺绑定时局部重选，保留指定料。网表同步复用已核选型表，落板后导出装配复验。

[4.4 检查与恢复](../../../docs/release-4.4.md#44-现场流程)　先按页回读并执行门禁。单页不结束整图，受阻先继续独立页。全图核系统端点后再同步。按原任务记录层数目标，验收前检查 canStop。

先区分新建与续画。[新建、分页和网表同步](../../../docs/project-flow.md)有独立命令。用户要求新建工程时用 project-create --apply 自动完成，不要求预先打开原理图。已有工程直接核对现有页。全图通过且任务包含建板时用 pcb-sync --from-schematic --create-if-missing --parts 本轮选型.json --apply。

用户要求先展示时按[验收点](../../../docs/continuous.md#验收点)登记。单页通过继续剩余页，合并全图后复核。单网失败不结束整板任务。

[连续执行](../../../docs/continuous.md)　任务已含的阶段由助手主动完成，逐阶段跑门禁、修局部和复验。用受控入口自动切页。任务内的技术核验无需再问一次。

按任务取一条[专项案例](../../../docs/specialists.md)。引擎已返回 library 时直接复用，未命中沿用当前工程依据。

按[设计原则](../../../CONSTITUTION.md)处理授权和局部失败。已有原理图转 PCB 直接走[同工程入口](../../../docs/release-4.4.md#同工程画板)。续画只读当前阶段、已确认范围和最新项目状态。只查用户指定资料和模块库。无须定位历史工程。

多层、球阵和高速 PCB 走[本地引擎](../../../docs/route-engine.md)，复用同版账本。一个局部受阻时，先看 [恢复方法](../../../docs/release-4.4.md#局部恢复)，优先执行不依赖它的工作。已明确授权的同范围操作无需反复请示。输出只列进展、待办、缺测和需要用户决定的事项。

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
