---
name: pcb-placement
description: PCB 功能分区、局部试排、元件旋转、碰撞与越界检查，布局回读确认后交给布线。
---

# PCB 布局

[立创库模型预检](../../../docs/parts-3d.md)　新增或替换器件先查绑定。对照同步回执的 placed 与 modelPending，换料后用同版装配导出复验。缺模型先补该位号，保留其他布局与走线。

[4.4 检查与恢复](../../../docs/release-4.4.md#44-现场流程)　多层与指定层数先登记 goal。stack 分开设置与回读，物理层缺测时保留目标并用 compare 离线比较端接、时钟和去耦。复用当前同版证据，验收用 checkpoint。

[连续执行](../../../docs/continuous.md)　试排后主动用带 --stack 的 --assembly 快照检查。按实际要求修局部，布局布线一并委托时核验合格后继续。

按[专项案例](../../../docs/specialists.md)的 placement 和 bga 比较试摆，先给关键脚留出口和回流。案例中直达孔数量只描述所见连接。

按[布局和叠层](../../../docs/release-4.4.md#布局和叠层)补 physicalSpec、回流、关键脚对与朝向证据。电源先保留输入旁路、自举、开关和反馈路径。普通器件放宽间距不扩大关键回路。

1. 先看[层数决策](../../../docs/pcb-tools.md#先确定层数与布线范围)，无层数要求的新设计先用双层试排。从[执行步骤](../eda-execution/SKILL.md)取得当前快照和项目约束。先用 `node tools/pcb-plan.mjs stack 层数决策.json --snapshot 现场.json --partial` 核对层数与启用层 ID。原板读数矛盾时保留冲突记录，不推定原层数。固定板框、孔、禁布区、接口、锁定器件及插拔包络。既有板标出不可移动区和受影响的线、孔、泪滴与丝印。
   首次摆件前按[铺铜规划](../pcb-pouring/SKILL.md)核实参考面、热焊盘网络与载流走廊。通过 plan 检查后再试排。布局确认前用 pcb-quality --partial 复核 placement，异网侵入专用区先修局部。
2. 以主控、电源和接口为锚点，按有效引脚连接分组。共享电源地不单独作为分组依据。先留 BGA 扇出、关键总线、参考面和回流通道，再摆晶振与去耦、反馈与外围。按需读[布局案例](../pcb-layout-patterns/SKILL.md)。
3. 每次只处理一个局部。在项目内按 [试排输入](../../../examples/pcb-place.json) 填真实外廓、层、允许角度、候选中心、障碍及关键焊盘偏移。运行 `node tools/pcb-plan.mjs place 输入.json --snapshot 导入.json --stack 叠层.json`。从合法项中比较焊盘距离、交叉、同组对齐和可布性，检查高度与实物包络。输入约定见[工具说明](../../../docs/pcb-tools.md)。 先按 bestByAngle 比较主芯片朝向，链接输入旁路两端、反馈、增益和接口目标。已有中心距依据用 links[].maxMil 和 evidence。保留最优朝向及淘汰原因。
4. BLOCKED 时查冲突方向、旋转或扩大候选区。无合法项时回到分区，不削减净空。局部挤在接口侧而相邻区域留空时，先排除禁布、绝缘及安装需求，再把可动支路向可用区域展开，比较主链长度、交叉、回流、丝印和通道。不得为解决局部拥挤直接增加铜层。按官方 API 落位并逐批回读真实焊盘。助手依据回读和装配几何复核旋转、背面镜像、接口朝向和封装间距。
5. 多层或球阵板在确认前用[分层与试算](../../../docs/pcb-routing-plan.md)验证通道与出口。BGA 优先直引，按飞线、参考和禁孔选孔。用[联合规划](../../../docs/pcb-joint.md)先验证时钟及多端主干。按功能填入 quality.modules 及关键脚对。没有脚距上限时用 measureOnly 记录实测，禁止虚构上限。采集 `--assembly` 快照并按[装配复核](../../../docs/pcb-quality.md)执行 `pcb-quality.mjs --partial`，有试算时同传 `--state 项目.route-state.json`。检查 contacts、close、maskPairs 和 inkPairs。先移开相撞器件，再考虑压缩空白。比较候选的 longestLinks、朝向、回流与通道，核查 bands 中的间隔是否用于接口、禁布、散热或隔离。reviewCompactness 为 true 时列出待审脚对和保留理由。不得用焊盘包围框代替模型，也不要仅按全板占用率压缩。 另核 [deviceChecks](../../../docs/release-2.4.md) 两端铜边与电容规格。BYPASS_GAP 优先移动或旋转主芯片与邻近电容，禁止靠删除脚对或改成 measureOnly 放行。
6. 复核整板及关键局部，记录任务范围与门禁证据。用户要求等待展示反馈时再停。按[阶段规则](../../../docs/release-4.4.md#局部恢复)区分装配阻断和制造待办，再进入 [pcb-routing](../pcb-routing/SKILL.md)。
