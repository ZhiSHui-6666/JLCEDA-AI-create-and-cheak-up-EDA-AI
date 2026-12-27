---
name: schematic-page
description: 在当前图册列页、批建分页、按 UUID 改名并处理原理图 A3、A4 等实际模板的右下标题栏禁区、可用面积、分区框留白和多页导出。
---

# 分页与模板分区

[4.4 检查与恢复](../../../docs/release-4.4.md#44-现场流程)　先查框内内容跨度、功能链、网标与其导线 ID 的距离及对应引脚行。G16 用 design.mjs labels 试排，先同一行外端错列再局部调整。保留可读字号和线 ID，禁止把文字全局撒到空地。修后复验全图。

按[分页流程](../../../docs/project-flow.md#分页)先用 node tools/sch-page.mjs list，再按实际分区用 batch --names "P1,P2,P3" --create。单页改名用 rename --uuid 页UUID --name 新页名。已登记页复用原 UUID。

[连续执行](../../../docs/continuous.md)　ensure 对复用或新建的目标页自动切换并核验。只查清单用 --stay。用 focus --document 指定已核实的图页 UUID。

用 sch-page ensure --name 页名 核对清单。恢复时传 --uuid 已登记UUID，缺页或不符时保留现场。已有页、同名页或创建未确认时禁止另建替代页。保留已通过页 UUID，按[页面返工](../../../docs/release-4.4.md#页面返工)修复。

1. 确认活动页，执行 `node tools/sch-export.mjs 模板.svg`。每页单独采集。优先读取实际图幅和标题栏单元格。多页 ZIP 必须唯一匹配当前页。切页、改变纸张或模板后重新采集。
2. 试排用 `node tools/sch-layout.mjs plan 输入.json --template 模板.svg --intent 意图.json --parts 选型.json --out 方案.json --svg 预览.svg`。自动合并右下禁区与人工保留区。多重候选、坐标变换或无法识别时先核实实际模板，禁止猜一块固定百分比的禁区去写图。
3. 新图比较行列候选与可回收空白，必要时在未落图新稿的整页重排使用 `--reflow`。保留边距、区间、标注与标题，再看 framePercent 和主链走向。低于 75% 要检查空带或说明留白用途，85% 是候选优化目标。禁止拉空框掩盖拥挤、跨区或大块无用空间。局部修改保持已确认的框和锁定件。
4. 保存重开后导出同版 SVG，用 `sch-layout.mjs check` 同时传入 --layout、--intent、--parts 和 --svg。逐区查器件、引脚、标注、导线、旗标与框相交的情况。现场标题栏超出预留区即重新试排。核完[图面](../schematic-visual-check/SKILL.md)再交付。
