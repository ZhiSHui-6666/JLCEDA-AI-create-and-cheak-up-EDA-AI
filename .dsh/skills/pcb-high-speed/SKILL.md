---
name: pcb-high-speed
description: 规划或复查 DDR、时钟、差分与同步数据组的源端、接收端路径、用层、换孔和长度预算。
---

# 高速信号与分支路径

[4.4 检查与恢复](../../../docs/release-4.4.md#44-现场流程)　多层与指定层数先登记 goal。stack 分开设置与回读，物理层缺测时保留目标并用 compare 离线比较端接、时钟和去耦。复用当前同版证据，验收用 checkpoint。

从[专项案例](../../../docs/specialists.md)查 bus 与 bga。核对独立数据网和实际共享负载，先规划地址与控制主干，逐对复核正负端和参考层。

按 [4.3 联合流程](../../../docs/pcb-joint.md) 填全差分 P/N、各负载和端接脚、最小和最大间距、换孔中心距与差值预算。多负载填 chain 或 star，单端在 routingPlan.trunks 登记。用[本地引擎](../../../docs/route-engine.md) solve 在同一份几何验证全部目标和两脚数据组，按需补缺失探针。成对网络不能拆成两条单端主干，pairDrafts 只供核对。确认后用 next 取一条。PAIR_LAYER、PAIR_GAP、PAIR_SKEW、BYTE_SPREAD 未解决不得写入该组。按[引出预算](../../../docs/pcb-joint.md#焊盘引出和失败恢复)核对端点，失败不妨碍其他组离线诊断。

试排前确定高速层与相邻参考面。多层板将 highSpeed.pairs 和 groups 对照 routingPlan.groups，整对或同一字节组统一分配。试摆后先按[分层与试算](../../../docs/pcb-routing-plan.md)读出口与代表支路。多个参考候选按[铜区字段](../../../docs/pcb-copper.md#决策字段)填写 protect。信号过孔跨层按[端点避空](../../../docs/pcb-copper.md#高速信号换层)复核孔径、净距与附近回流孔。重算后查看 REFERENCE_SPLIT 涉及的网与线段，另核回流过孔、换层和端点避空。

在布局确认前比较主控朝向和存储器顺序，保存 layoutReview 和 highSpeed。换向需连同时钟、控制、端接、去耦和回流评估。直线投影仅作排序，不能证明时序。

以芯片手册、封装延迟、存储器拓扑、阻抗叠层和项目时序表为依据。先确认单点、分支或串接顺序，不能把一条网上所有线段的总长度当成每颗负载的飞行距离。

1. 在同一份叠层决策中填写 highSpeed.pairs 和 highSpeed.groups，按[字段示例](../../../docs/release-2.5.md)指定源脚、每颗负载和项目预算。CK、DQS 逐对贯穿扇出和主干。按字节通道组织 DQ、DQS、DM，另列地址控制组。特殊网名手工映射。
2. 优先分配成对的层、参考面与过孔，保持连续回流。预留调长走廊。单分支搜索只给路径候选，P/N 合并复核后再提交。不得为减少飞线先拉一侧跨板绕行。
3. `pcb-work.mjs audit` 查 speed.pairs、branches 和 groups。层集合不一致、孔数不对称或超过项目预算均回退候选。缺源脚、目标、预算或路径标缺测。受影响的组按[局部变更](../design-change-control/SKILL.md)冻结其他网络。

工具量的是焊盘中心至中心的平面最短路径，按通孔中心换层。弧段、盲埋孔、铜区连接、封装、孔桶、时延、参考完整性、间距与耦合另核。不要把同层集合、线长相近或 DRC 通过单独视作时序通过。
