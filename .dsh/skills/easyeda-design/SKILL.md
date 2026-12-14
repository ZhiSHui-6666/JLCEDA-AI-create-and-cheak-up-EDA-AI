---
name: easyeda-design
description: 嘉立创 EDA 官方 CLI 设计总入口。根据任务路由、确认目标、维护工程证据和各阶段验收。
---

# EasyEDA 设计流程

如果目标是按固定数据复现 LPC3250 四层练习板 PCB1，直接使用 [PCB1 专用技能](../easyeda-lpc3250-pcb1/SKILL.md) 和 [离线复现指南](../../../docs/lpc3250-pcb1.md)。生成本地副本无需连接会话。操作已打开的工程时按下面的流程确认目标。

1. 确定供电、接口、机械、装配和器件条件，记录用户确认的约束。
2. 通过官方 CLI 会话确认工程和活动文档。抓取元件、引脚、网络与几何原始状态。
3. 先形成设计意图和参数化方案，做样本验证后分批执行。改后按 ID、坐标和网表回读。
4. 按 [验收流程](../../../docs/workflow.md) 记录缺测、自动结果、人工证据和下一阶段入口。

| 工作 | 技能 |
|---|---|
| 建项目资料 | [project-init](../project-init/SKILL.md) |
| 电路拓扑与脚位 | [circuit-design](../circuit-design/SKILL.md) |
| 立创库选品 | [component-selecting](../component-selecting/SKILL.md) |
| 原理图生成与验证 | [schematic-drawing](../schematic-drawing/SKILL.md) |
| 原理图专项审查 | [check-schematic](../check-schematic/SKILL.md) |
| PCB 布局、布线、铺铜 | [pcb-drawing](../pcb-drawing/SKILL.md) |
| LPC3250 四层板 PCB1 离线复现、逐网追线 | [easyeda-lpc3250-pcb1](../easyeda-lpc3250-pcb1/SKILL.md) |
| PCB 打样前十二类审查 | [check-pcb](../check-pcb/SKILL.md) |
| 生产文件与物料交付 | [release](../release/SKILL.md) |
| CLI、MCP、API 签名 | [easyeda-api](../easyeda-api/SKILL.md) |

布局确认后进入布线。原理图审查通过并取得确认后进 PCB。生产包以 `fab-ready`、版本锁定和独立复核为入口。
