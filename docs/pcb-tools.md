# PCB 局部工作流

[4.3 执行顺序](release-4.4.md)统一阶段入口和回读证据。建板核层后、试排前执行[铺铜规划](pcb-copper.md)，布线保留专用区，终检核对制造文件。

2.4 操作详见[器件约束与批量试算](release-2.4.md)。双层同网多个端点仅作离线比较时可使用 `node tools/pcb-plan.mjs batch examples/pcb-batch.json`。单端点 route 和 batch 均可提供 maxVias。现场换料、改脚或变更决策后需复核受影响的布局与队列。

从仓库根目录运行 Node.js 20 以上。以下为示例路径，实际文件放在目标项目的 `_artifacts`。离线脚本不会向画板写入。快照、现场门禁、自查和显式提交连接当前 CLI。写板仅用 [pcb-commit 单分支步骤](release-4.4.md#布线)。真实操作遵守[会话和保存约定](cli.md)。

布局确认、局部布线和整板验收均执行[装配与布线检查](pcb-quality.md)。普通快照仅供定位。完整快照需要 Python 3.10 以上版本执行后续分析。

## 先确定层数与布线范围

从[层数样例](../examples/pcb-stack.json)建立项目本地决策文件。先运行 `node tools/pcb-plan.mjs stack 层数决策.json`，在布局评审和整板检查时核对现场。离线脚本只核字段与决策冲突，不能代替实际试排和电气评审。

1. 用户有明确要求时填 requestedLayers 和 requestSource。新设计用 `scope: "new"`，没有指定层数时以两层为试排起点。已有 PCB 用 `scope: "existing"`，existingLayers 取原板各项读数一致的实测值。冲突时先排查，保留原始快照。变更已有叠层需有 changeAuthorization，保留原始资料并复核受影响的内层网络。
2. 在 evidence 写明板框、不可移动的连接器、引脚逃线、载流通道、信号和回流路径的实际检查结果。先检查空白是否为禁布、安装或隔离留空。若局部拥挤，先试调整分区、旋转、交换合法位置、改变走线通道或局部换层，再核对关键网络与剩余飞线。不得依据器件总数、界面颜色、案例层数或一次寻路失败直接加层。
3. 未指定层数的新板若选择双层以外方案，显式给出 layers，并填写 trial 对象。constraint 写明未满足的指标，evidence 给双层试排或约束分析证据，alternative 记其他可行方案及取舍，benefit 说明改变叠层具体能解决什么及成本影响。阻抗、回流、EMI、热或密度等判断依据应来自当前项目和板厂数据。
4. 默认禁止整板自动布线。method 用 local 逐网审查外层局部 A* 候选，或用 manual 手工规划。只有本次明确授权才可记录 board-auto。autoAuthorization 需有 approved 为 true、source 原始授权依据、scope 范围、projectId、documentId 和 layers 允许的信号层 ID 数组。核对授权与现场，先锁定关键网络和禁布区，完工逐网复核。确认布局、要求完成布线都不能代替该授权。仓库桥接拒绝直接调用整板自动布线及其 JSON、SES 导入，决策文件不会解锁接口。检查不能控制外部程序或从线形推断操作历史。
5. 在建板后、确认布局前、走线前和保存重开后分别取新证据。决策检查只读字段，快照回放只反映采样时刻。局部和完整现场门禁都须提供同一决策。

```powershell
node tools/pcb-snapshot.mjs 现场.json --stack 层数决策.json
node tools/pcb-plan.mjs stack 层数决策.json --snapshot 现场.json --partial
node tools/pcb-gate.mjs --partial --stack 层数决策.json --state 项目.route-state.json
node tools/pcb-gate.mjs --stack 层数决策.json --state 项目.route-state.json
```

| 回读项 | 停止条件或后续操作 |
|---|---|
| counts | planned、editor、enabled、physical、rules 任意冲突即阻断。未知或读取失败标缺测。自定义规则按[初始目标](release-4.4.md#目标层数与设置)登记同层板厂配置并回读内容。核对板厂规则原文，名称只能提供线索。 |
| active、physical | 启用的信号层和内电层包含隐藏层，按 ID 与物理铜层比对。另查实际顺序、介质和板厚。多层焊盘不增加铜层数量。 |
| used、usage | 实际图元只能用合法且启用的铜层，空闲层可以没有走线。多层板逐层填写 layerRoles，例如 `{"15":"reference","16":"signal"}`。内电层和指定参考面禁止布信号线。底层直线长度占比过低仅提示复核。 |
| projection | 将内层直线假设投影到底层，计数异层异网严格交叉。未计端点、重合、圆弧或净距，结果仅供评估返工，禁止据此直接删除内层或平移走线。 |
| reference、filled | 仅双层板默认 returnPath 为 `{"mode":"pour","net":"GND","layers":[1,2]}`。完整检查要求预期网和层有对应定义和 fill 为 true 且有路径的实际填充记录。局部允许尚未铺铜。若采用其他网络或层，明确替换该记录。 |

替代回流方案可用 `{"mode":"plane","layer":15,"net":"GND","evidence":"项目复核记录"}` 或 `{"mode":"routed","net":"GND","evidence":"项目复核记录"}`。基础层数检查核实内电层启用及类型或指定网络存在走线，当前完整门禁另按 copperPlan 核对制造铜区与同网锚点，必须另外核对平面归属、隔离、地过孔及回流连续性。仅有填充记录也不能证明全网导通。使用合成[冲突快照](../examples/pcb-layer-conflict.json)配合层数样例应得 BLOCKED，退出码 1。缺测退出码 2。

## 每次任务只取一组信息

| 当前问题 | 操作 |
|---|---|
| 这个模块如何摆放 | 用[案例库](../.dsh/knowledge/INDEX.md)按芯片和拓扑找参考，再查 `near` |
| 上次失败如何处理 | 用[记忆库](../.dsh/memory/INDEX.md)查阶段或标签 |
| 实际焊盘和飞线在哪里 | 用下方快照、focus，按网或位号查 |
| 能否布通 | 局部候选、真实 DRC、飞线与网表分别复核 |
| 能否交付 | 按[验收流程](workflow.md)独立判定 |

```powershell
node tools/sessions.mjs
node tools/eda-selfcheck.mjs --status
node tools/pcb-snapshot.mjs before.json --assembly --stack 层数决策.json
node tools/pcb-focus.mjs before.json --ref U1 --limit 5
node tools/pcb-focus.mjs before.json --net 3V3 --limit 8 --offset 0
node tools/pcb-audit.mjs before.json --net GND --stack 层数决策.json
```

快照拒绝覆盖，改后和重开后分别用新文件。检查 session、工程及 PCB 文档 UUID、客户端与 CLI 版本。抓取组件、焊盘、线、弧、孔、折线、覆铜定义和填充、叠层、规则、飞线与 DRC。快照期间避免并发编辑。focus 只用于定位，未识别的复合焊盘 ID 需按实际库回读。

## 规划预览

4.3 多层和球阵布局确认前先按[分层规划](pcb-routing-plan.md)执行 plan、[本地引擎](route-engine.md) solve，最后执行 ready。确认后用 [pcb-work.mjs](release-4.4.md) 做 survey、branch、compare 和 audit。内层候选必须同时核对实际叠层与信号用途。下述旧工具保留给外层局部试算。

```powershell
node tools/pcb-plan.mjs place examples/pcb-place.json
node tools/pcb-plan.mjs route examples/pcb-route.json
```

[试排](../examples/pcb-place.json)和[寻路](../examples/pcb-route.json)是合成离线样本。所有长度使用 mil，示例数值只用于测试。输入边界 `bounds` 和障碍 `box` 均为 [左,下,右,上]。只在板内已知可用的矩形区域试算。按实物和实铜外缘构造保守障碍，含非矩形板边外部、开槽、禁布和机械包络。障碍缺省层或层 12 作用于所有层。工具再按 clearance 留量，寻路额外加半线宽，换层按孔外径对所有障碍检查。接触障碍留量边界时按冲突处理。

- 正式试排带 `--snapshot 导入.json --stack 叠层.json`，自动加入专用铜区障碍。上面的无参数演示只查矩形几何。试排每次一个未锁器件。size 为包含焊盘、器件及装配外廓的保守宽高，centers 为候选外廓中心。pin 为零度时相对中心的焊盘偏移，target 为另一端实际绝对坐标，角度为逆时针。先排除越界与碰撞，再按加权直线距离排序。需另查翻面、连接器朝向、交叉、回路、通道和真实装配余量。
- 独立 `pcb-plan.mjs route` 的局部 A* 支持外层 1、2 和水平、垂直、45° 段。start/end 为 [x,y,层]，grid 为搜索步长。线宽固定，折点和换层代价分别为 bendCost 与 via.cost。换层只建通孔候选，孔径 hole 和外径 diameter 均取项目规则。非网格终点用短斜段和直段接入，层切换两侧保留同一坐标。maxStates 默认 50000，最多 200000。
- 规划输入由当前项目快照和约束构造，不能直接将案例或 focus 的分页数据传给求解器。双层候选必须提供 viaKeepouts，写入所有焊盘、开窗和禁孔区矩形，包括起点终点。允许同网走线进入焊盘，过孔另按外径和间距避让。工具不处理整板推挤、内层寻路、差分配对、等长和阻抗计算。PREVIEW 供方案选择，BLOCKED 要调整局部规划。只允许在已确认布局上执行正式布线。实写先验证一件，其后每批最多五件，回读真实对象并复核。
- audit 的 duplicate 是同层同网同端点，overlap 为共线交叠，cycle 为端点图回路，viaReview 为直线接触层少于两层的孔，unfilled 为没有填充记录的覆铜。它不切分全部交点，不评估真实铜面连通，不能与包含焊盘和交点的专项算法混用计数。REVIEW 表示仍需复核。

## 恢复与验收

```powershell
node tools/pcb-progress.mjs board.progress.json before.json confirm "已登记的布局确认记录及位置" PA9 PA10 --stack 层数决策.json --state 项目.route-state.json
node tools/pcb-progress.mjs board.progress.json before.json status
node tools/pcb-progress.mjs board.progress.json before.json block "待查局部间距冲突"
node tools/pcb-progress.mjs board.progress.json after.json done "本组回读和局部检查证据" PA9 --stack 层数决策.json --state 项目.route-state.json
```

任务含布线且已过技术检查时记录原要求和实测依据并运行 confirm，用户明确要求先展示时等待其决定，按项目明确的优先级传入本轮网络清单。confirm 会重建待办，记录 --stack 决策摘要并保留历史。done 要求同一文档、布局签名和决策内容未变、飞线分页完整且当前网没有剩余飞线。旧队列缺少摘要、决策发生变化或状态为 stale 时，先复核变更，再按确认记录重建队列。实际完成项要另核。项目快照没有覆盖所有机械条件，恢复时仍查 STATUS、实际布线和规则。

布线中用 `node tools/pcb-gate.mjs --partial --stack 层数决策.json --state 项目.route-state.json`。完整检查用 `node tools/pcb-gate.mjs --stack 层数决策.json --state 项目.route-state.json` 和 `node tools/eda-selfcheck.mjs --stack 层数决策.json`。工程线宽统一写入 stack.widths，另传 --widths 必须完全一致。详细 DRC 未完成或飞线缺测均不通过。局部几何通过不代表飞线清零。完成真实铜区检查、重算、保存、重开、网表回读和人工审查后，才能给相应阶段结论。
