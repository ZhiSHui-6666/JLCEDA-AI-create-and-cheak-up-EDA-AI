---
name: schematic-scoring
description: 对原理图候选版式进行比较，在满足图幅、锁定和防重叠约束后比较局部连接与偏移。
---

# 选择版式

[4.4 检查与恢复](../../../docs/release-4.4.md#44-现场流程)　先查框内内容跨度、功能链、网标与其导线 ID 的距离及对应引脚行。G16 用 design.mjs labels 试排，先同一行外端错列再局部调整。保留可读字号和线 ID，禁止把文字全局撒到空地。修后复验全图。

先核 display 完整性与净距，才比较框覆盖和布线成本。标注缺失、目的不明的隐藏或越界不能用留白分抵消。

运行 `node tools/sch-layout.mjs score 方案.json --intent 引脚意图.json --parts 选型.json --limit 3`。先查当前 count，非零就处理冲突。scores 为生成时的候选记录，手改输入后应重新规划。只比较同一输入和相同局部连接的候选。

工具优先减少冲突，再比较局部连线估算、预计折弯、占用面积和偏移成本。公式见[工具说明](../../../docs/schematic-layout.md)。核对实际信号方向、对齐、重复电路一致性和用户约束。未填 links 时 length 与 bends 只表示未提供估算关系。按 scores 中的 signalCost 复核实体线方案，结合 modules 中的 coverage、density 和 similarity 判断分区留白与参考版式偏差。无映射时相似度为空。分数不能抵消断链、越框或缺测。
