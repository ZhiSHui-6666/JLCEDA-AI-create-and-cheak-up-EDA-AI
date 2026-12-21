---
name: schematic-page
description: 处理原理图 A3、A4 等实际模板的右下标题栏禁区、可用面积、分区框留白和多页导出。
---

# 按模板分区

用 sch-page ensure --name 页名 核对清单。恢复时传 --uuid 已登记UUID，缺页或不符时保留现场。已有页、同名页或创建未确认时禁止另建替代页。保留已通过页 UUID，按[页面返工](../../../docs/release-4.1.md#页面返工)修复。

1. 确认活动页，执行 `node tools/sch-export.mjs 模板.svg`。每页单独采集。优先读取实际图幅和标题栏单元格。多页 ZIP 必须唯一匹配当前页。切页、改变纸张或模板后重新采集。
2. 试排用 `node tools/sch-layout.mjs plan 输入.json --template 模板.svg --intent 意图.json --parts 选型.json --out 方案.json --svg 预览.svg`。自动合并右下禁区与人工保留区。多重候选、坐标变换或无法识别时先核实实际模板，禁止猜一块固定百分比的禁区去写图。
3. 新图比较行列候选与可回收空白，必要时在未落图新稿的整页重排使用 `--reflow`。保留边距、区间、标注与标题，再看 framePercent 和主链走向。低于 75% 要检查空带或说明留白用途，85% 是候选优化目标。禁止拉空框掩盖拥挤、跨区或大块无用空间。局部修改保持已确认的框和锁定件。
4. 保存重开后导出同版 SVG，用 `sch-layout.mjs check` 同时传入 --layout、--intent、--parts 和 --svg。逐区查器件、引脚、标注、导线、旗标与框相交的情况。现场标题栏超出预留区即重新试排。核完[图面](../schematic-visual-check/SKILL.md)再交付。
