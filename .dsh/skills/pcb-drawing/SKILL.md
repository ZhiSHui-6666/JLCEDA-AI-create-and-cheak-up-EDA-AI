---
name: pcb-drawing
description: 在官方 CLI 会话下同步原理图网表并做 PCB 布局、布线、铺铜和丝印。
---

# PCB 生成

[立创库模型预检](../../../docs/parts-3d.md)　新增或替换器件先查绑定。对照同步回执的 placed 与 modelPending，换料后用同版装配导出复验。缺模型先补该位号，保留其他布局与走线。

[4.4 检查与恢复](../../../docs/release-4.4.md#44-现场流程)　多层与指定层数先登记 goal。stack 分开设置与回读，物理层缺测时保留目标并用 compare 离线比较端接、时钟和去耦。复用当前同版证据，验收用 checkpoint。

[连续执行](../../../docs/continuous.md)　任务已包含布线时，记录技术核验与原要求后进入下一步。按试排、提交、铜区与终检主动执行门禁。

用[专项案例](../../../docs/specialists.md)辅助推断摆位、工艺和分层。已有 library 摘要时直接复用。缺少案例时继续现有设计流程。

全图门禁通过且已要求转板时先走[PCB 网表同步](../../../docs/project-flow.md#同步网表)。用 node tools/pcb-sync.mjs --from-schematic --create-if-missing --parts 本轮选型.json --apply。已有板先核差异，完成后重新采集装配与布线快照。仅做现有板同步时省略 --create-if-missing。

分步核实时使用 [from-schematic 和 use-pcb](../../../docs/release-4.4.md#同工程画板)。直接续画现有 PCB 时，核对当前页和已完成区域，按需绑定当前目标。

区分铜层数量、信号层集合与实际已用层。双层优先同层，多层按叠层和组分配通道。试排前核[热设计](../pcb-thermal/SKILL.md)，完成后进入[打样检查](../check-pcb/SKILL.md)及[发布](../release/SKILL.md)。

4.3 先读[阶段步骤](../../../docs/release-4.4.md)。布局先查器件型号与实际引脚，用手册核旁路和回流，再看模块整齐程度。试摆后按通道分组，多层或高速设计用[本地引擎](../../../docs/route-engine.md) solve，读取候选摘要和当前失败项。寻路只生成候选，提交另行核验。

先按 [eda-execution](../eda-execution/SKILL.md) 确认目标和进度。先读[装配检查顺序](../../../docs/pcb-quality.md)。只加载当前行的专项，每次处理一个功能区或一个网。

| 当前动作 | 读取 | 结束条件 |
|---|---|---|
| 定层数和布线范围 | [层数决策](../../../docs/pcb-tools.md#先确定层数与布线范围) | 先读用户约束及实际层叠，保存选择依据 |
| 查先例 | [pcb-layout-patterns](../pcb-layout-patterns/SKILL.md) | 明确可迁移关系和项目差异 |
| 布局前定铜区 | [铺铜规划](../pcb-pouring/SKILL.md) | 查用途、保留空间、check --stage plan 通过 |
| 试排 | [pcb-placement](../pcb-placement/SKILL.md) | 实际焊盘回读和干涉检查 |
| 多层或球阵板 | [分层规划](../../../docs/pcb-routing-plan.md) | 规划组别、出口与通道，试算后再展示确认 |
| 通道规划 | [pcb-route-planning](../pcb-route-planning/SKILL.md) | 分配信号层、参考面、出口与预算 |
| 高速组 | [pcb-high-speed](../pcb-high-speed/SKILL.md) | 逐接收端路径、用层与时序证据 |
| 逐网布线 | [pcb-routing](../pcb-routing/SKILL.md) | 逐组连通，剩余飞线有明确归属 |
| 消除冲突 | [pcb-repair](../pcb-repair/SKILL.md) | 差异、网表和 DRC 复核 |
| 铺铜 | [pcb-pouring](../pcb-pouring/SKILL.md) | 铜区重算、回流和整板门禁复核 |

## 判断下一步

- 按[阶段资料](../../../docs/release-4.4.md)核机械、真实层序、板厂依据、引脚及回流，先复用已有快照。布局早期就试算最难的几组，随位置变化更新禁孔和铜区。
- 对照 pending 与实际阻断项。未完成丝印精修可以继续核实关键出口。需要用户明确授予的测试例外见[装配检查](../../../docs/pcb-quality.md#测试板暂记)。已有连续执行授权覆盖当前布局时，核实范围后登记一次。
- 按[局部恢复](../../../docs/release-4.4.md#局部恢复)解决卡点。独立试算不写板。正式提交经同一账本逐支路预检、保存并核对回读。未授权整板自动布线时不用整板路由器。
- 通过[规则格式](../../../examples/pcb-widths.json)登记分层宽度，核对换层、完整差分和高速路径。铜区受影响时重算。最终保存重开，执行[完整审查](../check-pcb/SKILL.md)，不能把 pending 当作已消除。
