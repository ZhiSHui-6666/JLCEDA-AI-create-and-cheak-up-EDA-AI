---
name: component-selecting
description: 按电气、封装和采购约束找立创库器件，记录真实库身份。
---

# 立创库选品

1. 从固定需求提取功能、额定值、封装、焊接能力、成本和替代条件。
2. 用 `node tools/parts-search.mjs "<关键词>"` 实查器件或 LCSC 料号。记录厂家、完整型号、LCSC、symbol/footprint、`libraryUuid` 和 `uuid`。
3. 用规格书和真实库数据对上引脚、极性、焊盘、尺寸、公差、温度和替代关系。初选与最终冻结分别留记录。
4. 库匹配和购买能力独立核验。库存、价格、MOQ 和时间依据来自采购渠道；没有数据标 `unverified`。关键料未取得可采购证据时报告风险。
