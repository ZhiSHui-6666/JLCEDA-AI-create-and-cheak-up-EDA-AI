---
name: schematic-drawing
description: 按冻结的设计意图生成或局部修复原理图，核对电气、版式和封装。
---

# 原理图生成 · 4.3

[4.4 检查与恢复](../../../docs/release-4.4.md#44-现场流程)　先查框内内容跨度、功能链、网标与其导线 ID 的距离及对应引脚行。G16 用 design.mjs labels 试排，先同一行外端错列再局部调整。保留可读字号和线 ID，禁止把文字全局撒到空地。修后复验全图。

[连续执行](../../../docs/continuous.md)　绘制、修改完成主动检查当前页。route-nets --apply 携带 --layout、--parts、--pages 自动检查。其他方式落图用 sch-layout capture 传入原计划、意图和选型并复查。

强制保留位号、阻容感实值和时钟频率。IC 完整型号可放同区标题。先读[显示和页面规则](../../../docs/release-4.4.md#原理图)，原页存在就保留 UUID。禁止 hideNames、删页重画或通过隐藏参数过门禁。

按[实际模板](../schematic-page/SKILL.md)提取右下禁区。先核目标页、元件库身份、封装、所有引脚与图幅。准备逐脚意图、[选型记录](../component-selecting/SKILL.md)和分区内的主链、支路。每步只读当前块，保存本轮方案、回读和检查文件。

1. 新图或重排先查 `node tools/memory.mjs search --stage schematic --limit 3`、`node tools/sch-layout.mjs search <功能或型号> --limit 3`。按[试排](../schematic-placement/SKILL.md)产生带坐标的方案。记录 dataset、synthetic、matches，演示库不得当作成品证据。缺少版式按信号主链和角色布局。试排传入 `--template 模板.svg --intent 引脚意图.json --parts 选型.json`。遇到用户局部修改走[修复](../schematic-repair/SKILL.md)，冻结未涉及区域。
2. 试排无冲突后按实际方案逐区画框、放器件和文字。先验证一个样本，之后每批最多五件并回读。每批对照选型记录核对供应商编号、实值、型号和封装。核对实际坐标、可见属性和引脚后按[模块内连线](../schematic-routing/SKILL.md)规划。首次摆放所需外廓可用真实符号样本回读。
3. 放置后、走线后和保存重开后，均按[图面检查](../schematic-visual-check/SKILL.md)采集新快照并用 `--layout` 对照同一份目标方案。先自行处理可定位的问题，保留每轮差异。记录用户纠正见[原理图经验](../schematic-memory/SKILL.md)。
4. 同版 SVG 逐段核对，检查网名压自身线和反向重描。分区框、标注、引脚和位号归属全部通过，再把结果作为已完成图面展示。未通过时定位到框、标注或线组，局部修复后复验，独立图页继续。单页通过仍需核整图。缺测不得记为通过。不要等用户发截图才查框线。

- 新画或重排整页前，参照[分区版式与闭合边框](references/layout-reference.md)规划块位和局部走线。用户给出版式参考时，先看整页渲染，提取分区、对齐、留白和标注做法。
- 同区信号必须连成实体线。信号每区至多一个网名，跨区才以网名桥接。禁止用逐脚短桩拼电路。
- 按当前图页运行 `node tools/route-nets.mjs 引脚意图.json --layout 方案.json`，核对后再写。已有线页按[局部变更](../design-change-control/SKILL.md)用 `--replace-id`，禁止清页。多页写入保留 origin.target，逐页过门禁并核整图网表。
- 用 `node tools/sch-gate.mjs --layout 方案.json --intent 全图意图.json --parts 选型.json --pages 1`、`sch-lint` 和 `eda-selfcheck`。按项目替换页数，多页逐页执行，版式和选型限当前页。网表逐脚核对真实名称、短路、断网与漏接，NC 逐脚核对符号与手册。
- 保存并重新打开目标页后读回，导出 SVG，逐框目视复核四边闭合、标注间距和标题栏。核对页数、封装和设计拓扑，再进独立审图。
- [自动检查口径](../../../docs/workflow.md) 列明 G4、G5、G9、G14–G16 的测量与缺测判定。
