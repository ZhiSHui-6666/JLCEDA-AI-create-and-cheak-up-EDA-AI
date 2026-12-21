---
name: schematic-scoring
description: 对原理图候选版式进行比较，在满足图幅、锁定和防重叠约束后比较局部连接与偏移。
---

# 选择版式

先核 display 完整性与净距，才比较框覆盖和布线成本。标注缺失、目的不明的隐藏或越界不能用留白分抵消。

运行 `node tools/sch-layout.mjs score 方案.json --intent 引脚意图.json --parts 选型.json --limit 3`。先查当前 count，非零就处理冲突。scores 为生成时的候选记录，手改输入后应重新规划。只比较同一输入和相同局部连接的候选。

工具优先减少冲突，再比较局部连线估算、预计折弯、占用面积和偏移成本。公式见[工具说明](../../../docs/schematic-layout.md)。核对实际信号方向、对齐、重复电路一致性和用户约束。未填 links 时 length 与 bends 只表示未提供估算关系。按 scores 中的 signalCost 复核实体线方案，结合 modules 中的 coverage、density 和 similarity 判断分区留白与参考版式偏差。无映射时相似度为空。分数不能抵消断链、越框或缺测。
