# 本地布线引擎 4.3

[专项库](specialists.md)与引擎共用离线接口。执行 node tools/route-engine.mjs library 查看目录。analyze 和 solve 返回 library 摘要。guide 中可传 {"library":{"module":"ddr3-dual"}} 精选模块，或 {"library":false} 关闭建议。已有报告可直接复用。

面向 DSH V4.1 Flash 和其他能调用 Node.js 20+ 的客户端。使用整套发布目录，无需安装 npm 依赖、训练模型、连接 EDA 或启动服务。引擎读取本轮板快照、分层决策和账本，只给出诊断或候选。现场操作按[执行步骤](release-4.4.md#布线)交给现有桥接。

## 最短流程

solve 同步返回 gate 与 followUp。先看[连续执行说明](continuous.md)。求解状态和门禁状态分开读，按具体问题补采与修复。

1. 试摆后取得同版 mil 快照和完整飞线。已有可信叠层和 routingPlan 时直接 solve。缺计划时用 [plan](pcb-routing-plan.md) 出草案并核实实际层、工艺、回流和铜区。普通无高速、无 BGA、未启用 routingPlan 的双层板可直接用原简明路径。
2. 只想看层资源、出口和冲突时执行 analyze。要试算就执行 solve，已包含 analyze。模型先读 stdout 摘要，仅取报告中相关的失败、出口、通道和建议。旧的 joint 和 probe 保留作定向诊断，成功结果无需再跑一遍。
3. 按 ready、装配检查、布局确认、survey、next 或 branch、pcb-commit 预检及单支路回读继续。存在联合队列先 next。已部分提交时按新快照 survey 及 next 续作。提交失败先按[恢复步骤](release-4.4.md#局部恢复)核对现场。反复执行 solve 或新建空账本无法恢复未确认的写入。

以下示例可在仓库根目录运行。真实工程把示例路径替换为本轮项目内的文件。--state 复用同一预算账本，--out 每次用新文件名。

```powershell
node tools/route-engine.mjs analyze examples/pcb-bga.json --stack examples/pcb-bga-stack.json
node tools/route-engine.mjs solve examples/pcb-joint.json --stack examples/pcb-joint-stack.json --input examples/pcb-joint-input.json --state _artifacts/demo/engine41.route-state.json
node tools/pcb-work.mjs ready examples/pcb-joint.json --stack examples/pcb-joint-stack.json --state _artifacts/demo/engine41.route-state.json
node tools/route-engine.mjs history --state _artifacts/demo/engine41.route-state.json
node tools/route-engine.mjs cases PAIR_REQUIRED
```

合成示例预期 joint.count 为 8，依次含时钟对、地址主干与选通对。同一输入复跑时看 work.searches 和 work.reused。粗规划与检查仍会运行。--out 写完整 JSON，--full 在 stdout 展开完整结果。模型通常只需摘要。

## 自动提取下一条候选

对已有 routingPlan 的板，确认布局并完成同版 survey 后可直接使用 next。引擎先按联合队列取一条。队列已完成时，复用同版代表试算，或根据实际飞线、焊盘、过孔和已有线端生成一条普通支路。无需模型手写坐标。无唯一锚点时回到显式 branch。需要指定普通网络时传 --input 文件，内容如 `{"net":"DATA"}`，不能越过待提交的联合队列。

```powershell
node tools/pcb-work.mjs survey examples/pcb-joint.json --stack examples/pcb-joint-stack.json --state _artifacts/demo/engine41.route-state.json
node tools/route-engine.mjs next examples/pcb-joint.json --stack examples/pcb-joint-stack.json --state _artifacts/demo/engine41.route-state.json --out _artifacts/demo/one41.json
```

next 的 PREVIEW 文件直接用于 pcb-commit 预检。再次 next 不推进提交游标。保存回读成功后重新 survey。本例仅演示离线候选，未提供装配和制造验收证据。

## 程序接口

```js
import {runEngine, compact} from './lib/router-engine.mjs';
const state = {version:1, branches:{}}; // 仅新工程初次创建
const result = runEngine({mode:'solve', board, stack, state, input:{}});
const summary = compact(result);
```

[程序入口](../lib/router-engine.mjs)同步返回对象。调用者负责持久化更新后的 state、隔离目标和串行写账本。推荐用 [CLI](../tools/route-engine.mjs) 取得文件锁和原子替换。协议标识为 `cli-eda.route/1`。输入快照含 target、unit、层表、stack、rules、组件及铜图元、完整 rats 和 DRC。参考[合成板](../examples/pcb-joint.json)和[分层决策](../examples/pcb-joint-stack.json)。长度用 mil，命名为 Mm 的预算用 mm。

| 可选 input 字段 | 作用 |
|---|---|
| global | tileMil 默认 100，rounds 默认 3 且最多 8，maxCells 默认 160000。为粗规划预算 |
| negotiation | maxRipups 默认 4，设为 0 可停用重排。maxVictims 默认 2，范围 1 至 4 |
| joint | grids、maxStates、maxMs 及 byNet 局部参数，见[联合参数](pcb-joint.md#规划输入)。兼容顶层 grids、maxStates 和 maxMs |
| probes | [代表支路](../examples/pcb-routing-probe.json)对象数组。缺少直连焊盘锚点时提供实际飞线的起终点 |
| autoProbe、maxProbes | 自动补足其余关键组的代表试算。默认开启，每批取 8、重点组数和指定样本数中的最大值，最多 64 条。已验证的组靠后，允许显式设置 0 到 64，仍受原阶段和单支路预算约束 |

```json
{
  "global": {"rounds": 3, "maxCells": 125000},
  "negotiation": {"maxRipups": 4, "maxVictims": 2},
  "joint": {"maxStates": 25000, "maxMs": 2000},
  "maxProbes": 2
}
```

| 返回状态 | 后续动作 |
|---|---|
| PREVIEW | next 已提取一条候选，按原流程预检。没有写入任何图元 |
| PLAN-ONLY | 查看层资源和诊断。未做详细寻路 |
| READY-FOR-REVIEW | 核查 joint、probes、ready 和铜区。仍需装配、布局与现场验收 |
| INCOMPLETE | 查 issues、copper、ready.pending。成对网拆错时核对报告 pairDrafts，按真实手册与项目补预算和拓扑 |
| BLOCKED | 按 joint.failures、untried 和 negotiations 处理失败子组。变更局部通道或出口后复用账本 |
| RECOVER | 查未完成队列或未核实写入，先核回执和最新快照 |
| ERROR | 核对输入、路径、单位、作用对象和预算参数 |

CLI 正常完成返回 0，输入或运行异常返回 1，未完成、受阻或待恢复返回 2。退出 2 时仍有决策结果。获准独立布线的范围以 ready 和 survey 的 independent 证据为准。完整报告 probes 中成功项的 input 可供后续 branch 复核。PROBE-ONLY 本身不能写入。

## 4.3 队列与重试

- solve 和兼容 joint 按优先级调度全部适用任务。摘要中 joint.coverage 显示总数、尝试、通过、受阻和未试数，failedIds 和 untried 保留具体 ID。阶段预算不足时未试任务也会带阻塞原因，两类计数可能重叠。完整报告的 attempts 会包含局部重排，不能用数组长度代替任务数。inspect 的统计只覆盖选定范围。
- 默认启用 autoRetry。可在诊断时传 false 只看既定方案。单次策略内粗网格和细网格只记一次。受阻时从剩余额度选择更细的网格、另一侧软引导和允许的备用信号层偏好。引导不会增加层、取消禁孔、改变端点或扩大边界。底层保留最多三种失败策略及原时间与展开数限制。缓存和无搜索的预算停止不计作新搜索。旧版账本根据缓存纠正失败策略数，已消耗的时间和状态不返还。
- 只要还有独立任务可以诊断，继续执行。命中阶段上限时查看 stats 的分组数据。剩余量可能是其他关键组的保留额。局部修改后复用原账本。禁止删账本、虚报上限或清板。对缺测、真实几何冲突和失败的候选分别处理。
- 平行等偏移的差分脚允许在已核定的孔径、孔距、层和过孔数内试算同步换层。每个换层点复核双方开窗与临时铜图元。层序不一致时查看 check.pLayers、nLayers、pRunsMil、nRunsMil 和 cause。只据实际焊盘与接收端证据调整出口。失败时有条件地尝试同层路径。禁止凭错误码断言器件旋转错误。
- 只有全部联合约束成立才形成新队列。未提交的旧队列在完整重算失败后失效，缓存仍保留。定向检查不会签发或替换队列。next 仅在普通支路未指定网名且同版 survey 放行的范围内尝试其他可用候选，deferred 记录被暂缓的支路。正式提交始终按单支路预检和回读执行。

## 计算边界

- [几何](../lib/router-geometry.mjs)只在同网身份匹配时允许距离小于 0.1 mil。使用实测圆形焊盘、过孔与线段的胶囊轮廓。矩形和旋转对象保守取包络。开窗默认保持禁孔框。有独立工艺依据时在 routingPlan.keepouts 填入 fixed、marginMil 和 evidence，设置 roundOpenings 为 true，重新生成同版包络，仅对吻合实测的圆形焊盘开窗使用圆形判定。固定禁孔区保留。
- [全局规划](../lib/router-global.mjs)将飞线和拓扑段映射到允许层，用网格容量、实体占用和历史拥塞代价迭代，并保存较优轮次。每段先给单层引导走廊，具体可用层与换孔由[详细寻路](../lib/router-search.mjs)核验。excess 为网格超载量，不能当作飞线数或 DRC。BGA 出口是优先方向，无法简单引出时按关键脚做局部试算。
- [联合规划](../lib/pcb-joint.mjs)支持同层、端点相对偏移一致的双轨搜索。转角、耦合间距、引出、用层和长度仍逐段复核。其他几何使用引出或领线引导与反向重试。多负载按 chain 或 star。highSpeed.groups 中的两脚数据线按已登记源和目标参与共享临时障碍，逐步检查组内长度差。组内超差仍需调整路径或调长，工具没有完成时序仿真。
- [局部重排](../lib/router-negotiate.mjs)仅暂时撤回有冲突的同优先级候选，所有受影响组恢复成功才采用。既有实体保持原状。搜索、缓存和预算停止单独统计。离线队列不会整板下发。
- 受控提交仍采全量基线，首件、每批和保存后均回读。支持内联回读时校验除新对象之外的几何、层和规则签名。签名吻合才只传新增图元、飞线与 DRC。缺少运行能力或签名变化则返回全量，异常增量转入回读恢复。stats 中 deltaBatches 和 payloadBytes 用于统计批内载荷，整体耗时还包括编辑器计算和保存。

## 案例与回归

按代码或模块查询[公开案例](../.dsh/knowledge/routing/cases.json)和恢复动作。history 保留本轮最近 100 项决策。没有训练或上传步骤。保存的 state、原始板、输出、日志和历史留在本地。运行 `npm run test:engine` 检查脱敏场景，`npm run release:check` 检查全套。比较速度时同时看新搜索数、展开状态、实际消除飞线、保存回读、同进度总耗时和 Token，按[测量说明](../UPGRADE.md#长期测量)执行。
