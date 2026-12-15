---
name: pcb-layout-patterns
description: 按器件、电源、存储器、接口等检索布局先例，提取相对坐标、取样和回流关系，选择可迁移的约束。
---

# 从对照板提取局部约束

- 查 [案例导航](../../knowledge/INDEX.md) 和 [默认电源模块](../easyeda-design/library/modules/README.md#默认电源模块)。按确切芯片、封装、引脚网名和负载拓扑核对，近似型号先列差异。
- 用 `node tools/knowledge.mjs search PMIC --routed --limit 2` 找到有走线的案例。优先选择同一模块具备完整引脚映射的版本，按实际层叠筛选。没有匹配项时转项目手册，不能用未布练习板指导走线。
- 用 `near <案例ID> <位号>` 查锚点和相邻件，再用 `net <案例ID> <网名>` 核实关联。对 Buck 查开关与反馈，对 MCU 查去耦、晶振和调试口，对存储器查拓扑、分组与换层，对接口查机械朝向和保护顺序。
- 输出局部记录，列源案例、适用条件、锚点与共网端、不可复制的差异、待核项。原点差仅用于生成候选。镜像、层、旋转、库原点与实际焊盘重算后交给 [pcb-placement](../pcb-placement/SKILL.md)。
