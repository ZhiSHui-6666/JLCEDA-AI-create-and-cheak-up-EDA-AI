---
name: schematic-placement
description: 原理图首次排版、整页重排或无模板试排。按模块和符号真实外廓生成坐标、预览及分区框。
---

# 原理图试排

[4.4 检查与恢复](../../../docs/release-4.4.md#44-现场流程)　先查框内内容跨度、功能链、网标与其导线 ID 的距离及对应引脚行。G16 用 design.mjs labels 试排，先同一行外端错列再局部调整。保留可读字号和线 ID，禁止把文字全局撒到空地。修后复验全图。

[专项案例](../../../docs/specialists.md)可用 schematic 对比同类模块的符号密度。保留位号、值及必要参数，在当前页局部重排。

试排输入的 labels 必须预留必要标注的真实外框。发生冲突先移标注，再调整局部间距。禁止清空 labels 或缩小到不可读来换取更高覆盖率。

先按[实际模板](../schematic-page/SKILL.md)提取标题栏。用 `--template` 试排并检查 framePercent。仅当同一方案无图面冲突时再比较可用空间。

先读[分区尺寸](../schematic-drawing/references/layout-reference.md)。按每页建立一个完整方案，块内局部执行。将计划的框坐标、标题、器件列表、锁定位置和间距共同保留。用户未固定框位置时可省略各块 box 自动分区，未落图新稿可以在允许整页重排时用 `plan --reflow` 重算。不要放宽间距来消除报错。

1. 读当前页的设计意图、图幅、锁定项及[版式偏好](../schematic-memory/SKILL.md)。有用户参考图就沿用其分区、朝向与留白。用[模块版式](../schematic-layout-patterns/SKILL.md)找同功能局部。缺少匹配项就用主链和支路安排位置。
2. 照[主链样例](../../../examples/sch-signal.json)及[连线步骤](../schematic-routing/SKILL.md)为目标页建立 JSON。按本机库或已回读样本填入实际朝向下的本体、引脚、可见位号与参数外廓。已有页面可用 `node tools/sch-layout.mjs capture --out 现场.json --draft 草稿.json`，按设计意图补充分区、mainPath、外围件 near 和 side、固定项。pinNumbers 与 pins 同序。现场操作先核会话及工程、文档 UUID。
3. 运行 `node tools/sch-layout.mjs plan 输入.json --template 模板.svg --intent 引脚意图.json --parts 选型.json --out 方案.json --svg 预览.svg`。只读摘要和当前分区。失败按位号进入[局部修复](../schematic-repair/SKILL.md)，多方案选择见[评分](../schematic-scoring/SKILL.md)。字段和缺测处理见[工具说明](../../../docs/schematic-layout.md)。
4. 通过后核对边框、朝向、文字与关键引脚出线空间。把选定版式、方案文件、锁定项写入 STATUS。交回[原理图生成](../schematic-drawing/SKILL.md)，用方案中每个分区的 box 和 parts[].at 落图。离线方案提供位置与信号走线预览，电源及地在现场整页规划时复核。
