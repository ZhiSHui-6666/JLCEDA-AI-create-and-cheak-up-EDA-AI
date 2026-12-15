---
name: pcb-drawing
description: 在官方 CLI 会话下做 PCB 布局、布线、铺铜和丝印。
---

# PCB 生成

先按 [eda-execution](../eda-execution/SKILL.md) 确认目标和进度。先读[装配检查顺序](../../../docs/pcb-quality.md)。只加载当前行的专项，每次处理一个功能区或一个网。

| 当前动作 | 读取 | 结束条件 |
|---|---|---|
| 定层数和布线范围 | [层数决策](../../../docs/pcb-tools.md#先确定层数与布线范围) | 先读用户约束及实际层叠，保存选择依据 |
| 查先例 | [pcb-layout-patterns](../pcb-layout-patterns/SKILL.md) | 明确可迁移关系和项目差异 |
| 试排 | [pcb-placement](../pcb-placement/SKILL.md) | 双轮回读、展示和确认 |
| 逐网布线 | [pcb-routing](../pcb-routing/SKILL.md) | 逐组连通，剩余飞线有明确归属 |
| 消除冲突 | [pcb-repair](../pcb-repair/SKILL.md) | 差异、网表和 DRC 复核 |
| 铺铜 | [pcb-pouring](../pcb-pouring/SKILL.md) | 铜区重算、回流和整板门禁复核 |

遇到失败先查[错误经验](../../memory/INDEX.md)，再按[工具说明](../../../docs/pcb-tools.md)处理。下列步骤保留整板验收顺序。

1. 先运行 `node tools/pcb-plan.mjs stack 层数决策.json`。用户明确要求优先，已有板保留实测层数。新板未指定则先试双层，变更层数要列出验证证据与替代方案。对照通过审查的原理图、排针镜像和真实焊盘，写入板框、孔和层叠。线宽、爬距、边距和孔按工程条件、供应商能力与板载规则确定。
2. 建板后、布局确认前、正式走线前均取新快照，用 `node tools/pcb-plan.mjs stack 层数决策.json --snapshot 现场.json --partial`。报告计划、编辑器、启用层、物理叠层、规则、实际用层和内层用途。冲突或缺测时停止写板，禁止直接删内层或改声明消除错误。先摆高约束部件。用真实焊盘确认连接器位置、方向、插拔空间和禁布区。对去耦、开关回路、晶振和参考平面优先留空间。采用[默认电源模块](../easyeda-design/library/modules/README.md#默认电源模块)时，对照 PCB 局部图和模块的 `rules` 检查摆位与回流。
3. 导出 `node tools/pcb-snapshot.mjs 现场.json --assembly --stack 层数决策.json`，执行 `node tools/pcb-quality.mjs 现场.json --partial --stack 层数决策.json --out 布局检查.json`。先解干涉、过孔与丝印问题，再检查各模块间距、关键脚对、布线通道和方向。缺测、冲突均不得更新确认队列。保存后重开、再读回并展示布局。用户确认布局后开始正式布线。默认按网局部规划，未经明确授权不运行整板自动布线。
4. 按项目风险安排时钟、差分、电源和普通信号。保持参考连续，换层时检查对称、回流和阻抗参数。按层使用不同线宽时登记可核验的规则，参照 [规则格式](../../../examples/pcb-widths.json)。
5. 先完成走线和换层过孔。同网和接地焊盘均先引出至开窗外再下孔。按 [布线专项](../pcb-routing/SKILL.md)核查过孔、锡膏、回流和例外。铺铜前运行 `node tools/pcb-gate.mjs --partial --stack 层数决策.json`，处理间距和走线几何问题。查看剩余飞线，逐项确认它们属于计划通过覆铜闭合的 GND 连接。
6. 采用双层 GND 方案时，走线定稿后分别在顶层和底层铺 GND 铜。按板载规则处理板边、槽孔和禁布区的净空，并清除孤岛。两层铺铜建好后重算，读回实际生成的铜区，确认接地焊盘经接地过孔或通孔焊盘接入地铜。
7. 按已选回流方案复核实际铜区后检查全板飞线，运行 `node tools/pcb-gate.mjs --stack 层数决策.json` 和 `node tools/eda-selfcheck.mjs --stack 层数决策.json`。要求飞线、DRC 间距错误、连接错误和其他错误均为零。保存重开后复核铺铜和检查结果，再检查泪滴、丝印、测试点和装配情况。
8. 铺铜后改动走线、过孔、元件、板框或间距规则时，重算受影响的铜层并重新检查飞线和 DRC。布线几何和电气验收的区分见 [工作流](../../../docs/workflow.md)。
