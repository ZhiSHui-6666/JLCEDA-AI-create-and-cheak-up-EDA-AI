# CLI EDA 2.5.0 · DSH V4.1 Flash 操作与迁移

> 历史版本和字段示例。实际操作使用 [2.7 当前步骤](release-2.7.md)，不要按旧示例清页、直接写线或省略现场证据。

每轮只读取当前任务的命令摘要。项目快照、预算账本、原始制造文件和完整报告保存在项目私有目录。下文命令在仓库根目录执行。现场操作先按 [CLI 约定](cli.md)核实会话、工程和活动文档。用户切换活动页后重新采集。沿用 [2.4 的选型预检、旁路距离和工艺复核](release-2.4.md)。

## 按任务选入口

| 当前问题 | 先做什么 | 不满足时 |
|---|---|---|
| 图幅、越框、留白 | [模板分区](../.dsh/skills/schematic-page/SKILL.md) | 核实际图幅与单元格，保留已确认的框 |
| 层数与拥塞 | [通道分配](../.dsh/skills/pcb-route-planning/SKILL.md) | 调整出口、预留或布局，禁止自动升层 |
| 时钟、差分、字节组 | [高速路径](../.dsh/skills/pcb-high-speed/SKILL.md) | 核源脚、各接收端与项目时序 |
| 局部返工 | [变更范围](../.dsh/skills/design-change-control/SKILL.md) | 保存原件，禁止清板和清页 |
| 供电、散热、铺铜 | [按网络用途复查](../.dsh/skills/pcb-thermal/SKILL.md) | 补手册、工艺、同版 Gerber 与连通证据 |

## 1. 原理图先采模板

```powershell
node tools/sch-export.mjs 模板.svg
node tools/sch-layout.mjs plan 输入.json --template 模板.svg --intent 意图.json --parts 选型.json --out 方案.json --svg 预览.svg
node tools/sch-layout.mjs check 回读.json --layout 方案.json --intent 意图.json --parts 选型.json --svg 重开导出.svg --out 检查.json
```

单位为 10 mil。用实际 SVG 的 viewBox 与右下标题表单元格获取禁区，合并其他 keepouts。多页压缩导出只取唯一匹配的当前页。有坐标变换、模板不符、单元格缺测时停止套用。无模板的演示仍可离线试排。现场门禁重新比对同版 SVG。不得将工具预览图当作编辑器导出。

framePercent 按框并集占扣除边距和禁区后可用面积的比例计算。新布局比较行列和扩展方案，低于 85% 增加留白代价，低于 75% 提示复查。框内主链、可见标注、引脚、实体连线和碰撞优先。已有框保留，仅未落图新稿可使用 --reflow。局部返工用 repair --only 和单页工程单个命名信号线组的 --replace-id。禁止 --wipe --apply。

## 2. 先分配通道，再局部寻路

```powershell
node tools/pcb-work.mjs survey examples/pcb-local.json --stack examples/pcb-local-stack.json --state demo.route-state.json
node tools/pcb-work.mjs branch examples/pcb-local.json --stack examples/pcb-local-stack.json --input examples/pcb-branch.json --state demo.route-state.json
node tools/pcb-work.mjs stats --state demo.route-state.json
```

公开示例为合成四层几何。输出 PREVIEW 时可查看点列如何绕开受保护的层，重复命令验证 cached 与 expanded。没有连接编辑器。实际任务须先完成[布局确认及装配检查](pcb-quality.md)，从同一份 --stack 和最新快照开始。整板自动布线与整板导入默认禁止，禁止循环下发全网。PCB 单位为 mil。

- survey 统计飞线经过的区域与线、孔、焊盘密度。可用 `--input` 传 `{"tileMil":100,"groups":{"D0":"BYTE0"},"priority":{"D0":2}}`。数字越小越先规划，0 留给供电及回流，按项目覆盖名称推断。热点是相对压力估计，不代表实际容量。
- branch 仅收一条分支。start 与 end 为同网真实焊盘、线端或通孔中心的 [x,y,层]。层要在已启用的实际物理铜层中，编辑器为 SIGNAL，内层用途显式为 signal 或 routing。内电层和电源预留层均排除。仅支持通孔候选。盲埋孔须另行核实。
- 依[输入示例](../examples/pcb-branch.json)从板厂规则提取线宽、净距、孔径和外径。bounds 是局部可走矩形，工具可核对单个轴对齐矩形板框的外边界。工程负责扣除实际板边、槽孔与机械限位。obstacles 追加障碍，envelopes 按图元 ID 给弧、异形焊盘、铜区保守矩形。跨层必须给 viaKeepouts，包含阻焊及锡膏开窗。工具追加已读焊盘与孔的包络。
- reservations 为 `[{"layer":2,"box":[120,0,180,120],"nets":["CLOCK"]}]` 形式的硬预留。corridors 为 `[{"layer":16,"box":[20,30,270,90]}]` 形式的优先走廊。只建议在指定走廊内走，离开走廊增加代价。实际项目范围与尺寸需重取。
- 局部 A* 在水平、竖直和 45° 网格中试算。grids 由粗到细最多 3 档，同层优先，已有可行路径时缩小细搜范围。默认每分支 50000 状态、3000 ms，上限 200000 状态、30000 ms。计时针对搜索，定期检查，允许少量超时。不含快照读取、建模和进程启动。
- 复用同一 --state 账本。相同现场及分支的搜索共享剩余预算，重复输入复用结果。失败也缓存。连续三次无解或预算耗尽先改变真实通道或布局，禁止只加预算或更换账本。每次使用新 --out 文件让控制台只打印摘要。旧版 pcb-plan route 与 batch 保留给外层试算，不能以此跳过多层审核。

## 3. 局部返工必须可对比

```powershell
node tools/pcb-work.mjs compare 基线.json --after 候选.json --stack 决策.json --input 范围.json --out 差异.json
```

范围文件按本次授权填写。示例只说明数据格式。

```json
{
  "nets":["D0"], "ids":["old-segment-id"], "layers":[1,16],
  "bounds":[50,20,300,180], "frozen":["RESET"], "pairs":[["CK_P","CK_N"]]
}
```

旧对象须列明 ID 且确认未锁。每次最多 3 网，每侧最多 64 个线孔对象。检查净变化、受影响网络、飞线和冻结对象。换孔补 viaEvidence，新增孔或明显变长需 justification 按网络说明。关键网增幅 10%、普通网 20% 是触发复核的流程阈值，电气限值另按手册。差分须成对复核。完成网按读回线、孔和弧段指纹冻结。旧进度缺指纹先对照已确认快照，复核后重新建档。

SCOPE-ONLY 仅表示改动范围检查通过。候选快照内的飞线不能充当重新计算的结果。任何写入另需获准、回读，并检查端点、网表、模型、参考和实际 DRC。通用桥接只拦常见的直接清除和自动布线调用，不能管控外部编辑器或任意脚本。

## 4. 审查层、路径和铜区

```powershell
node tools/pcb-work.mjs audit 现场.json --stack 决策.json --gerber 同版制造.zip --out 复核.json
node tools/pcb-gate.mjs --stack 决策.json --state 项目.route-state.json --out 完整门禁.json
```

第一条离线复核读 --gerber 或装配证据中的 Gerber，返回 BLOCKED、INCOMPLETE 或 OFFLINE-ONLY。第二条仅在已核对的现场运行。完整门禁复核高速与铜区，--partial 只作过程检查。报告保留各层普通折角、T 接、分支、孔与取整疑点，后四类仍须复核。DRC 分组、明细与总数冲突时保留可用分类，并继续几何检查，禁止报告通过。

下列字段追加到项目叠层决策。示例中的限值、网名、ID 及页码均需替换为本项目证据，不得复制为通用参数。

```json
{
  "highSpeed": {
    "pairs": [{"p":"CK_P","n":"CK_N","source":["U1.A1","U1.A2"],"targets":[["U2.C1","U2.C2"]],"maxDeltaMm":0.1}],
    "groups": [{"name":"BYTE0","members":[["D0","U1.B1","U2.D1"],["D1","U1.B2","U2.D2"]],"maxSpreadMm":0.5}]
  },
  "copperPlan": [
    {"layer":15,"role":"reference","net":"GND","anchors":["via-id"],"evidence":"叠层参考与回流记录"},
    {"layer":16,"role":"power","net":"VDD","anchors":["feed-via","load-via"],"minMm2":12,"evidence":"载流和压降核算"},
    {"layer":1,"role":"thermal","net":"VOUT","anchors":["tab-id"],"pad":"tab-id","minMm2":20,"process":"钢网与孔工艺记录","evidence":"实际封装引脚表与热设计记录"},
    {"layer":1,"role":"switch","net":"SW","anchors":["switch-id"],"maxMm2":4,"evidence":"开关回路布局记录"}
  ]
}
```

- 对每个计划平面指定网络和锚点。多网层分项填写。普通双层回流沿用 returnPath，其他已读铜区未登记时标缺测，非地载流铜、热焊盘等须逐项登记。敏感网补 sensitiveReview。独立采样脚用 sense 和 senseEvidence，与载流锚点分列。
- Gerber 支持指定格式的绝对毫米 4.5 文件，按物理顺序映射 GTL、G1…、GBL。区分 D03 闪绘和 G36 闭合区域，按 0.02 mm 步距估算连通区与同网中心覆盖。格式不支持、层缺失或重名均标缺测。未扣钻孔或验证实际孔跨层。离散孤岛、热连接、回流连续、压降与散热另行复核。
- 高速路径按源、各目标的中心线最短平面距离分别输出。工具不做信号完整性或时序签核。用层、孔数相同也需核对顺序与参考面。缺预算要保留缺测。

## 5. 复现与发布

运行 `npm test`、`npm run test:python`、`npm run pack:github`。打包脚本在干净目录重建示例、校验文件和文档链接、运行双进程缓存验证与测试，生成 ZIP 与 SHA-256。公开测试只含合成数据。真实快照、制造文件、运行报告、预算账本和本地资料库不随包发布。

测耗时用同版输入、同一模型和一致的完成标准。分开记录模型、工具和等待时间，列出首次搜索、复用、预算耗尽、返工对象和新增飞线。禁止把一次缓存复用外推为整板提速。
