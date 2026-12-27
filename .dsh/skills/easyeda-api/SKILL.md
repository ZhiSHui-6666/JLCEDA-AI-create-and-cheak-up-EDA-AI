---
name: easyeda-api
description: 通过嘉立创 EDA 内置 CLI/MCP 查能力、验证会话、调用 Source 和画布 API。
---

# 官方 CLI 与 API

通过本版桥接操作当前文档。需要从原理图建 PCB 时用[同工程画板](../../../docs/release-4.4.md#同工程画板)，不改挂原理图。

新工程、分页和原理图转板按[受控入口](../../../docs/project-flow.md)执行。新建先用空闲会话创建并绑定，已有工程先核目标和读写范围。使用 pcb-sync 代替直接调用 importChanges。通用桥接拒绝删页、直接建替代页、裸写 PCB 线孔。建页用 sch-page ensure，正式走线走[单分支核验](../../../docs/release-4.4.md#布线)。

- 查看 [CLI 连接说明](../../../docs/cli.md)。已有工程用 `node tools/sessions.mjs` 和 `node tools/workspace.mjs identify` 核实身份，绑定后执行 `node tools/eda-selfcheck.mjs --status`。
- 从安装版本查询接口。原理图优先查 `SCH_Source*`；PCB 可调用当前会话的 `PCB_*` 画布 API。
- 原理图坐标单位 10 mil，PCB 1 mil。代码用已核实的枚举成员。返回数据要 `return`，Promise 要 `await`。
- Source 写入查实际结果和持久化。画布图元变更按本机 API 文档核对 `toAsync → setState → done`，随后新读回。
- 小样通过后每个创建批次最多五件。按真实 ID 和坐标检查半落地。超时后先核对对象和连接。
- 多个会话时显式绑定工程，检查与试排不切换工程。配置、令牌、调试日志保持本机。
