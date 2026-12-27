# 后续升级和发布

4.4.1 增加[选型回归](test/part-model.test.mjs)和[导入前后测试](test/flow-431.test.mjs)。MODEL_REVIEW 仅作用于本次待导入的缺绑定普通料和身份冲突。查库故障降为待核，既有板不重导，保留真实几何验收。

4.4 新增 [真实失效模式的合成回归](test/release-44.test.mjs) 和 [装配回归](test/test_release44.py)。保留当前规则样本与逐页清单，检查新旧快照、未知回执、错行网标、局部修复和缺失模型。

先读[设计原则](CONSTITUTION.md)。升级检查由维护者和 CI 执行。画板时无需加载维护文档或重跑软件测试。

## 改规则前

- 先用最小可复现的案例确认问题。分清工具故障、输入缺测、局部几何失败、硬性禁止和交付待办。优先修计算、缓存、诊断及恢复流程。
- 只在既有行为无法表达时新增规则。记录作用对象和恢复条件。调整电气判据时保留失效案例，不能根据单板结果编造通用工艺值。
- 维护 [规则](policy/rules.json)、[优先级](policy/priorities.json)、[恢复动作](policy/recovery.json) 和[例外定义](policy/exceptions.json)。P0 保护目标与硬性条件，P1 处理受影响的操作或局部几何，P2 在交付前消除，P3 只建议。未知故障保留缺测。所有级别均可继续无关联的离线工作。
- 修改真实检查入口，覆盖成功、失败、跨目标、旧快照以及恢复分支。只增加 JSON、提示词或测试断言不能证明工具已执行新策略。每个例外都应能撤销并在终检失效。

## 审查和回归

| 命令 | 用途 |
|---|---|
| `npm run policy:conflicts` | 校验规则编号、原因、阶段、恢复策略、禁止例外及未知字段 |
| `npm run policy:check` | 同时比较原则、策略、入口和所有 Skill 的约束语句基线 |
| `npm run test:autonomy` | 检查局部放行、受限授权、超大导出和全板保护 |
| `npm run test:regression` | 回归原图保留、页面修复、跨工程、分层、差分和局部返工 |
| `npm run test:engine` | 回归本地引擎、几何、脱敏案例、冲突回退与增量回读 |
| `npm run test:performance` | 固定合成板的搜索工作量、缓存和测量口径 |
| `npm run release:check` | 执行规则检测、全部 Node 及 Python 测试 |
| `npm run pack:github` | 仅打包公开清单，在干净目录重跑回归、知识库、案例、链接与隐私检查 |

规则基线文件为 [reviewed.json](policy/reviewed.json)。扫描识别常见限制措辞、结构冲突及发布清单里 lib 和 tools 的常用拒绝分支。扫描不能理解所有自然语言或任意代码语义，仍需双向行为测试。修改限制时先检查具体文本与代码差异，记录新增、删除、扩大的条件和必要性。用 `node tools/policy.mjs snapshot` 打印候选基线。通过行为回归后把经审查的 JSON 保存为 UTF-8，随变更一起提交。CI 不自动更新基线。新增文件还须登记 [公开清单](tools/github-files.json)。主版本号由 package.json 维护，同步当前入口与发行文档，历史文档只留作参考。

## 固定历史场景

| 模块 | 原因与长期回归 | 测试 |
|---|---|---|
| 新建、分页和同步 | 空闲会话、创建中断、同板差异和回读 | flow-431、draw-here，npm run test:workflow |
| 原理图标注与续画 | 同名页复用、可见值、局部修改、真实叠层 | release-26、draw-here |
| 工作区和原工程保护 | 跨目标拒绝，直接使用已有原理图及缺板恢复 | release-27、draw-here、regression-40 |
| 存储接口布线 | CK 多负载、DQS 两极同层、选择性扇出、试算预算与回读 | release-29、release-30 |
| 球阵及装配 | 丝印待办、模型授权、板框开孔、引出段、独立支路与大文件 | autonomy、regression-40、policy |
| 本地引擎 | 同网端点、铜区冲突、差分拆分、字节组、候选恢复和命令协议 | router-41 |

## 长期测量

本地对明确授权的本轮日志运行 `node tools/metrics.mjs 会话.jsonl`。只统计轮内毫秒、消息用量、工具问询、提交回执和失败调用。记录不全时看 recorded，正式字段为 null。问询次数不能直接代表无效干预。对同一板型、模型、条件、阶段和进度保留两个本地 JSON，执行 `node tools/metrics.mjs compare 基线.json 本次.json`。

在汇总上补 caseId、milestone、initialRats、rats、quality、finished、tasks、recovered、recoverable、falseStops、decisions、unnecessaryQuestions、wastedCalls。按相同评分表复核质量和无效动作，缺失时留空。报告计算完成率、恢复率、误停率、飞线净消除率及可比的时间和输出 Token 变化。飞线比例不能替代工程完成率。原始日志、路径、项目名、板文件和实际坐标不进入公开仓库。

推送和 PR 由 [GitHub Actions](.github/workflows/check.yml) 跑离线回归并生成 ZIP。实机的代理选择、模型费用、实际叠层及制造效果需另用受控会话验证。建议保留三次同条件实测的中位数，分开记录等进度和最终结果。未达相同进度时不报节省。
