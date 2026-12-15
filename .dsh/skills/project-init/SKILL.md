---
name: project-init
description: 建立新 PCB 项目的决策快照、引脚意图和阶段记录。
---

# 项目初始化

1. 在 `Projects/<name>/` 建立 [决策快照](templates/决策快照.md)、[STATUS](templates/STATUS.md) 和 `BLUEPRINT.md`。
2. 记录供电与接口、器件与装配限制、板框和层数、预计生产物、尚待确认的工程值。按[层数决策](../../../docs/pcb-tools.md#先确定层数与布线范围)记录层数来源和布线范围。
3. 在 `BLUEPRINT.md` 记录拓扑和逐脚去向，另建机读的引脚意图 JSON。将选品、网表快照和图像留在项目 `_artifacts/`。
4. 每阶段在 `STATUS.md` 更新当前状态并追加变更记录。回退时关联受影响的下游结论。阶段状态与回读证据一起更新。
5. 需要新建或打开 EDA 工程时，在明确目标后以官方 CLI 本机帮助为准。做分析和准备资料可从磁盘开始。
