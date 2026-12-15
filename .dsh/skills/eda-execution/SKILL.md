---
name: eda-execution
description: 按会话身份执行 PCB 小批次任务，维护项目队列、消化缺测和中断恢复，适合短上下文模型。
---

# 一次处理一个局部

1. 读项目 STATUS 和决策快照。先查 `node tools/sessions.mjs` 与 `node tools/eda-selfcheck.mjs --status`，核对 session、工程与活动文档 UUID、版本。按[本机接口约定](../easyeda-api/SKILL.md)查签名。离线检索和预览不连接编辑器。
2. 用 `node tools/pcb-snapshot.mjs <新的快照.json>` 写到项目 _artifacts。布局确认、布线检查和进度更新使用 `--assembly` 生成的完整快照。每次采集使用新路径，包含模型和制造图的快照只能保存在本机。已有层数决策时追加 `--stack 层数决策.json`。取证后发现层数、层号或规则冲突，先保留原始快照并停止后续写板。摘要进上下文，原始大文件留在磁盘。用 `node tools/pcb-focus.mjs <快照.json> --ref U1 --limit 5` 查本组，或换成 `--net <网名>` 查目标网。
3. 先规划和检查，再执行已授权更改。新建先验证一件，之后每批最多五件。回读 ID、真实几何和网络。超时、缺测或半落地时先重新核身份和图元，再决定补写、修正或回退。保存检查明确结果和适用屏障。
4. 用户确认布局后，用最新快照建立[进度队列](../../../docs/pcb-tools.md)。confirm 和 done 同时传 `--stack 层数决策.json`，使用当前装配快照。每组有回读证据后更新。恢复时检查 status 和已完成项，布局或铜层配置签名改变则核对差异。旧队列不能代替用户确认。具体项目限制、已确认布局和阻塞记入 STATUS。
5. 发生用户纠正、修复复现或经验验证，按[记忆流程](../../memory/INDEX.md)登记去重，避免把工程专用坐标、参数或未经验证结论升级为通用规则。
