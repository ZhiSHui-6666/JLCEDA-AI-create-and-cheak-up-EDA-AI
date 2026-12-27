---
name: pcb-routing
description: PCB 按网络规划布线，使用局部 45° A* 候选、换层、绕障和剩余飞线检查。
---

# PCB 局部布线

[连续执行](../../../docs/continuous.md)　先读 gate 与 followUp，局部无解保留现场，优先验证独立网。提交后读 saved 和 gate，收尾主动跑完整门禁。

[专项案例](../../../docs/specialists.md)在 analyze 与 solve 内自动检索。只看 library 摘要与当前失败项。ORDER_HINT 只影响搜索顺序。没有匹配时沿原流程继续。

开始或恢复时重读[本阶段步骤](../../../docs/release-4.4.md#布线)。同层优先只适用于已分配的局部连接。多层需先分配出口和可用层。遵守同版 routingPlan、铜区与专用通道。首选和备用层须在该组 layers 内。试算与正式 branch 共用账本，PROBE-ONLY 不得提交，预检出现 RESERVED 时调整该分支。任何候选先过 pcb-commit 预检，禁止硬编码层号或用自编循环直接写板。

[本地引擎](../../../docs/route-engine.md)以 route-engine.mjs solve 生成离线候选。按[联合计划](../../../docs/pcb-joint.md)核对 joint.status 为 JOINT-ONLY，再按 ready、布局确认、survey、next 逐支路复核。禁止拆成无关联两次 branch。RECOVER 后先核对新快照和局部差异。最难的组暂时受阻时，按[局部恢复](../../../docs/release-4.4.md#局部恢复)处理互不占道的网络。已有 routingPlan 时，survey 后用 route-engine.mjs next --out 提取一条可预检候选。优先联合队列，其余普通飞线自动定位端点，缺测时再显式 branch。最终报告从 report 和 stats 生成。

默认禁止整板自动布线。可用等效的局部分析与候选策略，现场仍走受控单支路提交。禁止通过 GUI、脚本、外部布线器、整板导入或循环下发所有网络绕开。不得把布局确认当作整板自动布线授权。用户明确要求整板自动布线时，先核[范围和证据](../../../docs/pcb-tools.md#先确定层数与布线范围)，关键回路先规划并锁定，完成后逐网复核。仓库桥接拒绝直调整板布线及导入。授权记录仅供范围校验，不能解锁接口。如实记录实际方法，不根据成图猜测自动布线历史。

普通焊盘、阻焊开窗和独立锡膏开口内禁止打孔，包含同网和地。双层短支路先试同层，多层按通道和回流检查换层。确需换层时，先短引出，再在开窗外下孔。起终点、同网焊盘、异网焊盘和各类开窗全部写入 viaKeepouts。按[工艺例外](../../../docs/pcb-quality.md)逐孔处理封装自带孔及明确批准的特殊工艺。沿用布局确认时的 --stack 决策，禁止换文件或删除预算绕过阻断。

1. 核对本轮布线任务与布局门禁，登记依据。用最新快照和 `pcb-plan.mjs stack 层数决策.json --snapshot 现场.json --partial` 复核五项层数、内层用途和实际用层。层配置变化时旧进度失效。读项目进度、真实焊盘、飞线端点和已有铜线。以连通分量为单位选择一条未连分支，已有同网主干可作为目标。检查差分、时钟、功率回路与扇出优先级，按工程冲突决定先后。
2. 关键高速组按实际时序、阻抗、参考层和组内约束整组规划。常规点到点连接按[示例](../../../examples/pcb-route.json)建立局部约束。实际外层线宽、间距、孔和禁布区来自项目。把邻近焊盘、不同网络、已有线孔、板边和内层禁孔区保守包络为矩形。
3. 两种板型都先执行[通道规划](../pcb-route-planning/SKILL.md)，按[高速路径](../pcb-high-speed/SKILL.md)冻结关键组。重复搜索共用同一份 `--state`。双层外层备选落点可使用 `node tools/pcb-plan.mjs batch 分支.json` 对一个起点的多个同网落点试算。先看 rejected、attempts 和 stop。连续三次同因失败或耗尽预算时，先检查过道、换层或器件摆位，记录改变了什么。禁止重复启动相同搜索或盲目提高上限。单个端点可用 route。按[关键网络和批量试算规则](../../../docs/release-2.4.md)与[局限](../../../docs/pcb-tools.md)核对候选的拐点、过孔、端点和回流。不得自行升层或放宽制造约束。
4. 按[执行步骤](../eda-execution/SKILL.md)单件验证、分批写入，按网络、层、真实线段与飞线回读。运行 `node tools/pcb-gate.mjs --partial --stack 层数决策.json --state 项目.route-state.json`，线宽表统一写入 stack.widths。检查 quality.vias、nets、warnings。遇到同层两端反复换层、折返或反馈绕行，先比较同层与局部重排候选，记录选择理由。检查本组是否连通，同时确认未破坏其他网。
5. 异常进入 [pcb-repair](../pcb-repair/SKILL.md)。复查剩余飞线是否逐项属于规划的覆铜连接，确认后进入 [pcb-pouring](../pcb-pouring/SKILL.md)。
