---
name: schematic-repair
description: 处理原理图局部压线、遮挡和用户返工。限定可移动位号，冻结其余分区并核对前后差异。
---

# 只修受影响区域

[4.4 检查与恢复](../../../docs/release-4.4.md#44-现场流程)　先查框内内容跨度、功能链、网标与其导线 ID 的距离及对应引脚行。G16 用 design.mjs labels 试排，先同一行外端错列再局部调整。保留可读字号和线 ID，禁止把文字全局撒到空地。修后复验全图。

按[冻结与比较步骤](../../../docs/release-4.4.md#页面返工)记录修改前后 UUID。先分辨缺测、选型、标注或连线异常。无改善就停止相同操作，保留可用区域。禁止删页、重命名替代、批量清图和隐藏实值。

导线返工先按[局部变更](../design-change-control/SKILL.md)核对目标线组，禁止清页。

对 wireDrawing.overprints 按 id 核实实际属性，先试 suggestedAnchor，缺少候选时在该组附近留白。禁止隐藏必要网名、移动电气节点凑间距。对 retraced 保留主干、分支点和每个端点，先用逐脚意图验证局部分支再重画受影响组。每次重导 SVG 和复查网表，禁止按重复计数直接删现场线段。

存在器件冲突的页面先执行 `node tools/sch-layout.mjs repair 方案.json --snapshot 现场.json --only auto --intent 引脚意图.json --parts 选型.json --out 修复.json --svg 修复.svg`。auto 仅选择测得器件冲突中的未锁定位号。用户限定范围时改用明确位号。框线按 frames.restore 的目标坐标和 frames.unexpected 的实测框核对修复，不能直接删除未识别图元。仅有标题、导线或标注错误时按诊断单独修正对应图元。

遇到信号孤岛时按 flow.issues 中的区名、网名和引脚定位，先在原坐标试连。确需移动时用 `--only 位号列表 --intent 引脚意图.json`，保留其他器件。遇到 ATTRMATCHCODE 走[选型复核](../component-selecting/SKILL.md)。核对允许范围后应用变更并重新采集。每轮比较相同问题的数量和对象。若同一问题未减少，保留证据并改用其他可行分区或调整出线方向。无法改善时报告卡点，避免无变化循环。离线方案 ok 不能替代新的现场回读。

1. 读本轮问题清单和最新方案。若用户已手动移动器件，以现场回读更新坐标、属性和锁定项。核对受影响的引脚、导线、网标。保留已认可的区域。
2. 对局部摆放冲突执行 `node tools/sch-layout.mjs repair 方案.json --snapshot 现场.json --only C1,R2 --intent 引脚意图.json --parts 选型.json --out 修复.json --svg 修复.svg`。只传允许移动的位号。检查 moves 的前后位置，并用 check 复核。其他位号和分区框应保持原位置。
3. 同一器件内部叠字要调整文字偏移，穿框要核对连接方式，超出图幅要调整受影响的框或分页。仅移动器件解决不了这些问题。没有减少冲突就保留旧方案，改变具体约束后再算。涉及用户已确认的版式取舍再询问。
4. 修复文件只给离线方案。按[绘图步骤](../schematic-drawing/SKILL.md)核对后应用授权改动，重读受影响脚位和网表。禁止用整页清场代替局部修复。将用户纠正和有效修复按[记忆](../schematic-memory/SKILL.md)记录。
