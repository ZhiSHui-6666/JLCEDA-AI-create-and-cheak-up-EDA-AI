---
name: pcb-route-planning
description: 在 PCB 层数、布局和回流约束已核实时规划多层信号通道、拥塞优先级和局部寻路预算。
---

# 多层通道与试算

[4.4 检查与恢复](../../../docs/release-4.4.md#44-现场流程)　多层与指定层数先登记 goal。stack 分开设置与回读，物理层缺测时保留目标并用 compare 离线比较端接、时钟和去耦。复用当前同版证据，验收用 checkpoint。

[专项案例](../../../docs/specialists.md)的 process、layers 与 bga 分开匹配。工艺证据充分时可将 through 或 hdi 写入 physicalSpec.viaTechnology，在输入 library.module 指定模块。参考层和许可层以当前板为准。

多层或球阵板先读[分层与试算](../../../docs/pcb-routing-plan.md)。试摆后用 pcb-work plan 产生草案，确认 routingPlan 各组首选层、允许层、参考面、过孔预算与依据。[本地引擎](../../../docs/route-engine.md)默认运行 route-engine.mjs solve，统一分配通道并试算球阵出口、时钟、主干、差分和总线。看 joint.failures 与 ready.pending，缺测的代表支路按需补 probe。保持同一 --state，核对 coverage、untried 和 ready。缺项自主补测，局部受阻继续试算独立组。只有用户要求先看布局时才展示后等待。只取当前组对应的热点、出口和失败码。旧的单层通道压力不能代表其他层。

双层和多层先通过[铜区规划与占用检查](../pcb-pouring/SKILL.md)，确认后再 survey --state。读摘要中的铜区状态。缺计划可诊断，不能写板。exclusiveMil 自动加入异网分层障碍和通孔禁区，仍需单独输入焊盘与开窗禁孔。多层按物理次序选 SIGNAL 层，先为差分、数据字节和电源回流预留，再布使能和普通控制。不固定顶层，不要求每层都使用。

布局确认后从项目最新的含飞线快照开始。执行 `node tools/pcb-work.mjs survey 现场.json --stack 叠层.json --state 项目.route-state.json --out 区域.json`。只看摘要。层清单应与编辑器启用层、物理叠层、规则及 layerRoles 一致。参考面、电源面和未核实的内层不得作为可走线资源。

1. 先标出电源和回流占用、BGA 逃逸出口与换层回流孔，再按时钟、差分、字节组和普通信号分配通道。将冲突大的出口优先处理。名称猜测有歧义时用 `--input` 传 groups、priority 和 tileMil。按 byLayer、overloadTiles 和 peak 比较分层占用。压力分数只用于比较，需另核线宽、净距和通道实际容量。
2. 每次选择一个未连分支。先按实际器件方向分配入口、出口和层。用 reservations 独占指定区域，用 corridors 引导同组信号。重要成对或成组网络先读[高速路径](../pcb-high-speed/SKILL.md)。保留禁孔、异网铜和机械边界。输入格式见[四层合成分支](../../../examples/pcb-routing-probe.json)。
3. 联合队列先用 next 按序提取候选，复核保存后重新 survey。普通分支运行 `node tools/pcb-work.mjs branch 现场.json --stack 叠层.json --input 分支.json --state 项目.route-state.json --out 候选.json`。每个工程持续使用同一账本。先粗搜再局部细化，检查 stop、reason、nearby 和 remaining。重复输入命中缓存时跳过搜索。冻结原有良好走线。
4. 无解先定位封堵的出口或边界。尝试变更未冻结的通道预留或调整器件姿态。一套策略内多档网格合计一次。单支路预算用完或三个完整策略失败时保留证据，调整局部通道并继续独立任务。禁止重置账本、遍历坐标、拆成多个脚本绕过预算或自动升层。需要腾出空间时走[局部变更](../design-change-control/SKILL.md)。

阶段结束执行 `node tools/pcb-work.mjs stats --state 项目.route-state.json`，按前后差值记录搜索次数、复用次数、阻断、状态展开量和搜索毫秒数。实际模型用时和 Token 另取客户端统计。

PREVIEW 只给候选。工具不写板，不运行整板自动布线。跨层只生成通孔候选。真实板边、异形孔、回流、阻抗、装配及 DRC 按[PCB 布线](../pcb-routing/SKILL.md)核验。
