# 4.3 联合布线与提交说明

DSH V4.1 Flash 按下表选择入口。确认板框、层序、真实引脚、回流铜区和禁孔范围，保留现场及原账本。技术值来自本项目的器件、目标速率和板厂资料。打开 [4.3 工作步骤](release-4.4.md) 了解前后门禁。

| 当前任务 | 布局确认前 | 确认后 |
|---|---|---|
| 普通双层，无球阵、差分或 routingPlan | 装配、铜区与布局复核 | survey 后 branch |
| 多层或球阵普通支路 | plan、solve、ready | survey 后 branch |
| 有待布差分或多负载主干 | plan、solve、ready | survey 后 next，按计划每次一条，队列完成再 branch |

## 离线演练

以下使用[合成板](../examples/pcb-joint.json)、[决策样例](../examples/pcb-joint-stack.json)和[局部搜索参数](../examples/pcb-joint-input.json)。仅用于工具验证，不能套用其板厂参数。板上有两路时钟极性、两个接收端、一条多负载地址和一对选通。示例不含完整装配证据，不能实际提交。

```powershell
node tools/route-engine.mjs solve examples/pcb-joint.json --stack examples/pcb-joint-stack.json --input examples/pcb-joint-input.json --state _artifacts/demo/joint.route-state.json
node tools/pcb-work.mjs ready examples/pcb-joint.json --stack examples/pcb-joint-stack.json --state _artifacts/demo/joint.route-state.json
node tools/pcb-work.mjs survey examples/pcb-joint.json --stack examples/pcb-joint-stack.json --state _artifacts/demo/joint.route-state.json
node tools/pcb-work.mjs next examples/pcb-joint.json --stack examples/pcb-joint-stack.json --state _artifacts/demo/joint.route-state.json
node tools/pcb-work.mjs stats --state _artifacts/demo/joint.route-state.json
node tools/pcb-work.mjs report examples/pcb-joint.json --stack examples/pcb-joint-stack.json --state _artifacts/demo/joint.route-state.json
```

预期 solve 的 joint 先 CK_P / CK_N，再 A7，最后 DQS0_P / DQS0_N，共八个分支。next 只取第一个 CK_P，重复查看不推进游标。正常工程每次加 --out 新文件名，读取摘要和当前失败组。未提交时复跑同一 solve 使用缓存。

## 规划输入

1. 在同一份 --stack 中保存 [routingPlan](pcb-routing-plan.md)。highSpeed.pairs 列出每一对的 p、n、source 双脚和有序 targets 双脚数组。单个负载也要用二维数组。每一侧覆盖对应网络的所有焊盘，含端接脚。按真实信号定义 minGapMil、maxGapMil（成对边到边距离）、maxDeltaMm（平面长度差）。中途换层补 maxViaOffsetMil（两侧对应孔中心距上限）。同一对划入同一网络组，逐层登记相邻参考面，禁止将普通信号跨层选项作为差分许可。
2. DDR 的多负载地址、命令、控制、复位等在 routingPlan.trunks 填 net、source、targets。多目标的差分和单端主干都要明确 topology。chain 从源出发，按目标顺序依次连通，star 从同一源到每个目标。端接位置、支路结构必须按实际设计核定。可填 maxPathMm 限制每个源至负载的平面长度。复杂树形、非标网名需要明确登记和专项复核。不要凭脚号排序决定拓扑。
3. 配置 highSpeed.groups 中每个字节的 members，每项依次为网名、源脚、接收脚，另填 maxSpreadMm。已连通的成员一旦超过预算就先改绕行或调长空间。DQS 成功后仍需为同字节有飞线的 DQ / DM 试算代表支路。
4. --input 的 grids 可选，为递减的 1–3 档步长。未给出时按线宽与净距较小值生成两档。网格过粗且有空余档时补一档，设 autoGrid 为 false 可保留指定步长。可另填 bounds、width、clearance、layers、maxVias、maxStates、maxMs 和 fallbackEvidence。byNet 可以按正线网名或单端网名覆盖本组输入。既有扇出要从过孔接入时，在 access 中按脚名填写 [x,y,可用层]。程序复核同网过孔及焊盘至孔的已有路径。未给出 access 从原焊盘中心试算。距离默认 mil，带 Mm 的预算使用 mm。
5. 先看 plan 的优先级和各信号层拥塞。escape 对实际飞线端点计算朝向和可用出口。比较短直引、绕开焊盘后的换层和电源平面接入，优先给外圈保留可用直引，逐网扣除已有和拟用孔。direct / drill / unresolved 分开计数。直引建议不等于整条路径畅通。不得无差别执行全封装或外两圈批量下孔。实际采用的出口需重新回读并参与联合试算。

## 联合候选与证据

[本地引擎](route-engine.md)按时钟对、多负载主干、其他差分对和两脚数据组的顺序，在同一份临时几何中累积障碍和孔预算。平行同层时尝试双通道同步检查，其他情况使用分段引出或领线引导，失败可交换领线并尝试局部重排。兼容命令 pcb-work joint 可单独诊断。每段检查有序层、换层、线宽、同层最小边距、按分段归一进度的最大边距及长度差。按每个接收端核路径，检查总用层与孔数。任何关键组失败都不签发本轮新候选。

此算法只比较有限候选，不保证找出全部可行路径。复杂分支、已有单侧布线、不同相位换层和异形铜要局部复核。长度不包括封装和孔桶延迟，间距检查不验证阻抗、串扰和时序。最终须复核完整高速路径和制造文件。

| 结果 | 下一步 |
|---|---|
| JOINT_REQUIRED、PAIR_REQUIRED、TRUNK_REQUIRED | 补全组别和逐脚拓扑，先联合试算，再在其余通道上试算普通信号。 |
| PAIR_GAP、PAIR_LAYER、PAIR_VIA、PAIR_SKEW | 查成对通道、间距、过孔和绕行，先调局部出口。不能单独提交容易的一侧。 |
| JOINT_PIN、ACCESS、TRUNK_OPEN、TRUNK_LENGTH | 回读真实焊盘和连接分量，检查源、端接、接入孔及负载顺序。 |
| BYTE_SPREAD | 比较已接通成员的完整平面路径，先改最长绕行，按真实约束处理调长。 |
| JOINT-ONLY | 只读试算。看 readiness 和 pending，完成缺失试算、ready、装配和布局确认。 |
| JOINT_STALE、PAIR_PARTIAL | 回读最近保存和实际铜图元，保留已完成区域，不能用旧回执重发。 |

## 提交与异常恢复

确认布局、核实机械和电气条件后，从 survey --state 开始。next --out 单支路.json 提取一个候选，用 pcb-commit 核验该文件。执行 --apply 时会重做预检。收到 SAVED-RECHECK 后用新快照再次 survey。若为 SAVED-RECOVER，先补取现场快照、核对回执并恢复账本，禁止重发。联合候选不授权整板自动布线。禁止自行编写循环下发。未完成的队列阻止任意 branch 抢占通道。

桥接把同一批的写入和完整回读合并成一次调用，仍要首件验证、其后每批最多五件及逐批 DRC。每支路写入前和保存后各有独立快照。启用层在显示状态 1 和 2 之间的变化不单独使候选过期，禁用、层类型、物理叠层、规则和铜图元仍须核对。stats 分开记录预检、初始读取、批处理、保存和末次读取。编辑器内部写入和读取时间包含在 batchMs 内。

遇到 RECOVER，先核对会话及 PCB，获取异常之后的完整快照，逐 ID 对照外部变化、已写入和缺少的图元。禁止原样补发。若进程中断遗留 pending，确认旧进程已结束并复核实际差异后，survey 的 --input 传 recoveryEvidence 写明核对依据。部分成功需重新验证剩余几何和联合约束。最后用 report 从新快照重算每网飞线，禁止按聊天记忆推断已完成网络。

## 焊盘引出和失败恢复

焊盘中心和主干耦合间距不同。先核实端点和设计依据。确有非耦合引出预算时，给 highSpeed.pairs 中的对应项增加 breakout 对象。sourceMil、targetMil 分别是每支路两端允许的最大非耦合长度，evidence 写真实依据。无依据时保留严格全段检查，不从示例推导板厂值。若只有某一端有引出，另一端填 0。工具只在首末层按两极较长者限制对应比例，主干须保留正长度并包含两个边界采样点。过孔接入不享受引出预算，全程检查最小间距、换层配对与总长度差。

同层且两端平行对齐的差分脚位可直接试算一对 45° 收拢引线。工具按真实障碍、线宽、净距、引出预算和全程长度核验。没有可以采用的直接引出时仍走局部网格寻路，不自动降低规则。

PAIR_ENTRY 表示端点在当前预算下无法收拢，先核实焊盘和引出路径。局部失败后继续查看其他组及独立支路，见[局部恢复](release-4.4.md#局部恢复)。实际端接、完整路径时序和回流仍需单独验证。
