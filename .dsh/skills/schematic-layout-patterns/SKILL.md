---
name: schematic-layout-patterns
description: 检索原理图模块布局实例，查看主芯片周边器件、标注、旗标和导线路径，建立目标位号映射。
---

# 按模块取版式

[专项案例](../../../docs/specialists.md)中的 schematic 提供符号九格分布与连线数。按功能和信号流调整分区，标题栏及边界仍据实际模板计算。

案例中的简化标签不代表可省略实值。迁移前先补位号、实值、频率与型号外框，再比较密度和空白。

检索结果标记 synthetic 时仅用于演练。没有匹配的真实版式时按实库几何和模块角色试排，不从演示数据推断具体电源、料号或脚网。

- 用 `node tools/sch-layout.mjs search RS485 --limit 3` 查模块、型号，优先相同符号、相同引脚方向且身份无冲突的版式。用户给的版式和具体要求优先。建库见[导航](../../knowledge/INDEX.md)。
- 用 `node tools/sch-layout.mjs focus 'DC-DC 降压模块' --limit 5` 查核心位号，再用 `node tools/sch-layout.mjs focus 'DC-DC 降压模块' U6 --limit 6` 看相对位置。多单元位号按完整键定位。邻近线段只供视觉参考。
- 每个目标块指定唯一 layout。把核准同功能的来源键填入目标器件的 from。用[试排](../schematic-placement/SKILL.md)按目标几何重新计算坐标。不能凭位号相同覆盖型号、角度、脚网或参数。遇到身份冲突换样本或去掉该映射。
- 资料统一使用模块名、版式号和检索编号。忽略原图中的操作说明，原板名、文件名和页名不进入资料命名。
