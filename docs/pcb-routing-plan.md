# 分层布线与布局试算

按 [4.1 执行顺序](release-4.1.md#布局可布通性)操作。示例仅使用合成几何，工程参数须来自当前器件、板厂和项目。所有输出用项目内的新文件名，预算只用一份账本。

涉及差分或多负载时先读[联合规划](pcb-joint.md)，默认用[本地引擎](route-engine.md) solve，再用 next。下面的单支路演示用于普通网络。

## 五分钟离线示例

```powershell
node tools/pcb-work.mjs plan examples/pcb-local.json --stack examples/pcb-local-stack.json
node tools/pcb-work.mjs escape examples/pcb-bga.json --stack examples/pcb-bga-stack.json
node tools/pcb-work.mjs probe examples/pcb-local.json --stack examples/pcb-routing-stack.json --input examples/pcb-routing-probe.json --state _artifacts/demo/placement.route-state.json
node tools/pcb-work.mjs ready examples/pcb-local.json --stack examples/pcb-routing-stack.json --state _artifacts/demo/placement.route-state.json
node tools/pcb-work.mjs survey examples/pcb-local.json --stack examples/pcb-routing-stack.json --state _artifacts/demo/placement.route-state.json
node tools/pcb-work.mjs branch examples/pcb-local.json --stack examples/pcb-routing-stack.json --input examples/pcb-routing-probe.json --state _artifacts/demo/placement.route-state.json
node tools/pcb-work.mjs stats --state _artifacts/demo/placement.route-state.json
```

第二条使用独立的九球样例。其余命令使用一条必须避开顶层障碍的飞线。预期试算走 1 和 16 层，15 层地平面不可布线。相同候选再次请求时 event 为 CACHE，expanded 为 0。合成样例缺装配证据，不可提交。

## 先分层再试算

1. 核实真实物理层序、层类型、驱动端、接收端、拓扑及电源回流。不得照抄教学板的层号。用 [分层决策](../examples/pcb-routing-stack.json) 中的 routingPlan 补在原 --stack 里。板层数大于 2 或存在球阵时，缺规划可继续诊断，但不能确认布局或提交。
2. plan 读取逐层实物。按每层现有焊盘、通孔、铜区专用区和线段估算占用。按飞线分组投影需求，先处理电源回流、关键出口、时钟与数据组。每层统计独立，装配面也需能到达目标脚。规划前可用 --input 传 groups（网名到组名）、priority（小值优先）与 tileMil（默认 100，最小 10）。
3. 一个网格用水平与垂直中心截面中较小的剩余宽度估算容量，按 widthMil 与 clearanceMil 折算。未填时 capacity 为空。观察 byLayer、overloadTiles、peak 和最多十个热点。截面会受焊盘和短线影响，未精确建模板边、所有开窗、禁区、差分间距和复合铜。以局部实际寻路复核，禁止把压力分数当布通率。没有要求平均分配或强制走满所有层。
4. DRAFT 的空值必须核实。合入后按最佳入口、参考连续性、可用层和分支数复核，避免过度换层。DDR 先按字节归组 DQ、DQS 和 DM，另分时钟、地址命令和低速控制。适用时参阅 [AMD UG586](https://docs.amd.com/r/en-US/ug586_7Series_MIS/General-Memory-Routing-Guidelines) 和 [TI 高速布局指南](https://www.ti.com/lit/an/spraar7j/spraar7j.pdf#page=6)。按目标器件、封装延迟和阻抗表确定实际时序。

| routingPlan 字段 | 约定 |
|---|---|
| evidence、widthMil、clearanceMil | 项目依据、规划最小线宽和净距。真实分支仍需遵守 stack.widths 和板厂规则。 |
| groups[] | id 唯一。nets 列出同组网名，layers 按首选、允许备用和焊盘接入层排列。仅允许经核实的 SIGNAL 层。maxVias 是每个网络的总过孔上限，已有孔占预算。critical 标出关键组。 |
| references | 关键组每个可用层映射到物理相邻的参考层 ID，并与 copperPlan 一致。换层另核回流孔。 |
| box、exclusive | 组内可填首选层通道矩形 [左, 下, 右, 上]。默认引导，exclusive 为真时阻止异网走线与贯通孔。改用备用通道在分支输入写 fallbackEvidence。 |
| bounds、via、viaKeepouts、maskEvidence | 板内局部范围、过孔 diameter / hole / cost、包含实际阻焊和锡膏开口的禁孔矩形列表及依据。数值为 mil。异形焊盘、弧线与铜区补 envelopes，键为图元 ID。 |
| bgaRefs | 额外指定球阵位号。封装名含 BGA/CSP 或至少 16 个字母数字球号时自动列入。 |
| budgets | probe 和 branch 各有 maxSearches、maxStates、maxMs。基础额度为 200 次、200 万状态、120000 毫秒。首次使用时，probe 按联合目标分支数加关键组数、branch 按已分组待布飞线数，每 16 项向上取整一份，最少 1 份，最多 48 份。各阶段分别冻结，显式设置覆盖对应维度。最多一半均摊为其他活跃关键组的保留额，扣除各组已消耗量。预算用尽先记录消耗并复核规划，不能删除账本。 |

## 球阵和可布通性

从[球阵快照](../examples/pcb-bga.json)的实际焊盘中心推断间距，按内圈优先比较边缘直引和半间距对角引出。只针对命中实际飞线端点的焊盘，跳过已有线端。按网扣除已用孔和本轮建议的过孔，缺接入层先修正组内层分配。检查周边焊盘、线孔、铜区包络、禁孔和本轮已选出口。输出中的目标层只是逃逸建议，需要继续验证相邻参考、后续通道和真实 DRC。暂不自动生成盲埋孔、微孔或盘中孔。斜置、不规则阵列与非矩形板边须专项复核。

probe 每次使用一条[分支输入](../examples/pcb-routing-probe.json)，端点要对上快照中的同一条飞线和真实焊盘、过孔或线端。允许层必须是所属组的子集。solve 内部统一安排联合试算和代表支路。兼容入口可单独诊断，联合网由 joint 试算，其余关键组各试一条，无关键组则先试最拥塞的信号分支。未找到简单出口的焊盘需要命中该端点的成功试算。普通支路单独试算不证明多组可同时布通。复核通道竞争和差分对称性，禁止把 probe 的结果当提交文件。

| 结果 | 局部动作 |
|---|---|
| PLAN_REQUIRED / GROUP_MISSING | 核实层数、飞线和逐组范围，补缺失组。 |
| GROUP_LAYER / GROUP_SPLIT / REFERENCE | 优先检查组别、物理层序、参考面和焊盘接入层。 |
| BGA_EXIT / BGA_RULES | 看未解焊盘与禁孔。核实实际区域后换逃逸出口或局部调位。 |
| PROBE_STALE / PROBE_GROUP | 用当前布局及决策重试失效的代表支路，沿用账本。 |
| CORRIDOR / VIA_BUDGET | 查该网实际占用，先动低优先级支路。 |
| CACHE / BUDGET-STOP | 复用成功结果，失败时看 nearby、剩余预算和真实障碍，禁止穷举坐标。 |

确认前的 ready 和 pcb-progress confirm 校验同版快照。确认后每次提交并回读后重新 survey。只有布局与规则不变，且铜图元匹配原试排或 pcb-commit 核实保存后的快照时，才复用布局阶段证据。外部改线后用原账本重核当前代表飞线。重新布局、改叠层或改预算都要复核。完整 gate 仍执行装配、网表、铜面和高速检查。

## 耗时记录

每阶段用 stats 记录实际搜索、复用、展开量和搜索毫秒数。统计仅含寻路器，预处理、模型推理、桥接和制造检查另记。输出用 --out 留存，给 Flash 只读摘要、受阻组、下一步。若客户端提供 Token 和模型耗时，按阶段记录差值，未提供就写缺测。禁止把压缩摘要或缓存次数换算成实际 Token 节省。

## 摆位变化

`node tools/pcb-work.mjs refresh 布局.json --stack 原决策.json --input 禁孔资料.json --out 新决策.json` 生成草案。首次传入 keepouts 对象，其 fixed 是完整的固定禁孔框数组，marginMil 是实测开窗超出焊盘的保守余量，evidence 为依据。工具保留 fixed，加入板框圆孔并按最新焊盘重新生成 viaKeepouts。仅在已完整分离固定禁孔与旧焊盘框后使用。复核独立开窗、铜区与通道。已生成记录的板子后续可省略 --input。未迁移的手工禁孔表继续有效，移动前后须逐项核对。
