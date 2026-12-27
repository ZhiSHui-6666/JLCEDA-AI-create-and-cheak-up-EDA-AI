---
name: schematic-visual-check
description: 原理图布局验收、文字叠印、导线穿框和图面缺测排查，区分离线试排、现场回读与导出图。
---

# 版式检查

[4.4 检查与恢复](../../../docs/release-4.4.md#44-现场流程)　先查框内内容跨度、功能链、网标与其导线 ID 的距离及对应引脚行。G16 用 design.mjs labels 试排，先同一行外端错列再局部调整。保留可读字号和线 ID，禁止把文字全局撒到空地。修后复验全图。

核对 display、选型及同版 SVG。逐页检查完整型号或对应标题、位号、实值和频率。子部件脚号与坐标不能唯一匹配时列为缺测，保留原图。

1. 写入前运行 `node tools/sch-layout.mjs check 方案.json --intent 引脚意图.json --parts 选型.json`。发现压框、叠字或侵入禁区，按[局部修复](../schematic-repair/SKILL.md)处理。
2. 按[CLI 约定](../../../docs/cli.md)核身份和一致性。使用新文件名运行 `node tools/sch-layout.mjs capture --out 现场.json` 和 `node tools/sch-layout.mjs check 现场.json --layout 方案.json --out 诊断.json`。按位号、网名和线段坐标定位。未指定方案、缺失文字坐标、旋转框或本体时列出缺测。
   - FAIL 时按[修复](../schematic-repair/SKILL.md)调整，再采集新快照，重复核对直到通过或停止改善。无改善、身份变化、锁定冲突或缺测时暂停对应写入，记录具体原因。
   - 走线后和重开后均追加 `--intent 引脚意图.json --parts 选型.json`。查 outside、flow.issues 和 selection.issues。图框外残留版本号、孤立网标、同区断链和料号冲突都需处理。
   - SIGNAL-GEOMETRY-PASS 仍需用真实网表及 DRC 复核。GEOMETRY-PASS 只代表所采集的几何项通过。必须继续网表、导出图和独立审图。
3. 执行 sch-lint、sch-gate、逐脚网表和自检。保存、等待对应屏障并重开回读。用 `node tools/sch-export.mjs 现场.svg` 导出同一次回读的图。重新执行 `node tools/sch-layout.mjs check 现场.json --svg 现场.svg --layout 方案.json --intent 引脚意图.json --parts 选型.json --out 复核.json`。确认 svg.ok 为真，检查 wireDrawing 中 overprints 和 retraced 均为空，逐条复核 detours 和 pinContacts。导出图分组或坐标不符时重新采集，不能借用旧 SVG。再逐框复核边角、标注、标题和信号流。图面无法查看时把视觉项记为待核，不把几何估计当作目视结论。
4. 把本轮方案文件、问题清单、修复差异和重开证据分别留档。电气与封装交[独立审图](../check-schematic/SKILL.md)。
