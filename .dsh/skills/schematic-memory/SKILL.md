---
name: schematic-memory
description: 检索和保存用户确认的原理图分区、朝向、标注与局部修复偏好，隔离待核经验。
---

# 原理图经验

记忆中删页、清图或隐藏必要信息的做法不得直接复用。保留局部修改范围、前后差异与用户确认依据。

- 首次出图或重排前用 `node tools/memory.mjs search --stage schematic --limit 3`，按需加 `--tags 版式,反馈`。当前用户明确要求和项目约束优先。
- 每次纠正先把“原问题、受影响位号、选定改法、复核结果”记入项目。可跨工程复用的内容按[记忆流程](../../memory/INDEX.md)填写 stage 为 schematic 的条目，保存触发条件和证据，省略原板名、路径、ID 和绝对坐标。
- 仅普通设计运行 `node tools/memory.mjs add 经验.json` 去重并存入待核区。有依据后再复核等级。单页习惯只在本页使用，未验证案例不升为硬约束。
