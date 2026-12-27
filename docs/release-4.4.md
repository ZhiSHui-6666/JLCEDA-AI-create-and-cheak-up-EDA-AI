# CLI EDA 4.4.1 · DSH V4.1 Flash

[4.4.1 立创库选型与换料](parts-3d.md)　先核电气与封装，再查模型绑定及元数据。普通料缺绑定时局部重选，保留指定料。网表同步复用已核选型表，落板后导出装配复验。

多层、BGA、差分与总线试算默认使用[本地引擎](route-engine.md)。模型核实证据、选择局部调整并复核结果。工具负责计算层资源、路线、预算与重排。只读摘要和当前失败项。

按需阅读[设计原则](../CONSTITUTION.md)与[联合布线](pcb-joint.md)。 差分与 DDR 多负载网络先核全体接收端。solve 在临时几何中完成联合规划，next 才能按已确认顺序提取单支路。不得在已规划的时钟和多负载主干之前抢占其通道。

**首次进入 PCB 阶段先读[布局前规划](#布局前规划)。** 确定叠层和逐脚网络后先决定铜区与走线，再放置器件。多层或 BGA 板在确认布局前完成[分层和出口试算](#布局可布通性)。续画时核对已有实体、保留已确认区域，只补缺失的计划和证据。无需重建工程或删除旧线。

## 4.4 现场流程

先查[模块库](specialists.md)，沿用当前设计意图。先读具体位号、页号、组和下一项，保留其他已通过对象。命令在仓库根目录执行，文件放本轮项目内。示例中的层数只演示输入格式。

### 全图与局部返工

1. 逐页运行 sch-layout capture 和 sch-gate。按项目和页 UUID 保存器件、导线组、旗标清单。先捕获基线。改已有对象时用 sch-gate 的 --only-ids 或 capture 的 --only 列出逗号分隔的局部 ID。新增对象正常记录。整页旧线消失或清单外变更保留旧清单并提示恢复。原生客户端和外部脚本的修改只能在重新捕获时发现。
2. 执行 `node tools/design.mjs page 现场.json 当前版式.json 候选版式.json`。比较框内内容跨度、符号占比和留白。分数用于试排顺序。复核 pinContacts 和跨页端接。G16 按导线 ID 对网名字框到自身线段的最短距离做检查。上限为一倍字号，限在 5 到 12 个图纸坐标单位之间。一个单位为 10 mil。密集平行短线同时检查网名是否更接近另一行。这是本工具的可读性判据。
3. G16 或自身压线时执行 `node tools/design.mjs labels 现场.json 方案.json --out 试排.json`。密集单符号水平端口优先网标与引脚同行、短线外端对齐、相邻错列。保留字号、导线 ID、网名和页 UUID。空间不足可试同框平移符号与所属短线。没有候选时按 LOCAL_REPAIR 的 ID 分组修复。先核锁定、引脚与授权，单组试改通过后小批原位修改，再回读和导出。禁止把网标搬到框内任意空地、隐藏网名、重建全页或用临时脚本绕开检查。
4. `node tools/design.mjs system 意图1.json 意图2.json` 离线合并各页，再用 `node tools/sch-net-verify.mjs 意图1.json 意图2.json` 对照现场。先看 netlistMatched，再看 system。Zynq 时钟和上电复位检查跨器件端点，另核启动、复位、配置状态。普通测试点单端不一概判错。独立页照常推进。
5. 特殊网名用项目内 system-图册UUID.json，填 projectId、board、schematicId、family、aliases、required、pinRoles、rails 和 dispositions。family 可为 zynq7000，aliases 以 PS_CLK 等角色映射网名，pinRoles 以位号.脚号映射角色，required 和 rails 为字符串数组。可选角色的 dispositions[角色] 记录 source 和 reason。结合手册核实驱动能力、规格和上电顺序。
6. 原理图停点使用 sch-net-verify 加 --review 复核.json，提供 gates 全页新门禁文件路径数组、visual 和 drc 两条实测记录。页面队列有未检查项时继续，完成全图核对后展示。

### 目标层数与设置

绑定目标 PCB 后、首次试排前按原始任务登记。替换决策文件不能改变登记目标。

~~~json
{"preferred":6,"alternatives":[8],"instruction":"本轮优先评估六层，比较八层"}
~~~

~~~sh
node tools/design.mjs goal 目标.json
node tools/design.mjs goal
node tools/design.mjs stack 叠层任务.json
node tools/design.mjs stack 叠层任务.json --apply
~~~

- 已有板先记录实际层数和授权范围。未指定且无复杂约束的普通板按原流程。用户变更要求时保留原记录，登记 selected、changeInstruction 和同板 comparison。按工程、Board、图册、PCB 单独存档，迁移项目时一起迁移。
- 目标可带 fabricator，字段 layers、source、config 是对应层数、板厂来源和适用的原生规则对象。同层后补样本时用 changeInstruction 记录来源，无需重复询问。自定义规则需实际配置内容匹配。不要复制未知配置改名充当工艺依据。
- 叠层任务使用当前决策，含 scope、layers、layerRoles、physicalSpec、returnPath、physicalStackingConfiguration 和 ruleConfiguration。physicalSpec 是公差和逐层对照表。物理配置须为客户端可用且与板厂表对应的原生对象，规则对象与登记样本一致。不要把 getStackup 的返回结构或公差表直接当作写入参数。既有板需 changeAuthorization。已有线孔、铜区或降层涉及迁移时保留现场。
- 逐项核对[编辑器铜层](https://prodocs.lceda.cn/cn/api/reference/pro-api.pcb_layer.setthenumberofcopperlayers.html)、启用层 ID、[物理叠层](https://prodocs.lceda.cn/cn/api/reference/pro-api.pcb_layer.overwritecurrentphysicalstackingconfiguration.html)和[板厂规则](https://prodocs.lceda.cn/cn/api/reference/pro-api.pcb_drc.overwritecurrentruleconfiguration.html)。返回 false 或未生效时根据 next 在客户端加载对应配置，用不带 --apply 的同一命令复核。未确认写入先读回执。保留目标并先做独立布局比较。属性回读与保存后重新打开验证分开记录。

### 多候选与验收

- `node tools/design.mjs compare 决策.json 缩板前.json 当前.json --out 比较.json` 对照同板 DDR 飞线、半周长、字节组、地址控制、端接、时钟、去耦和旋转候选。筛除多项均劣的候选，分别在真实叠层上验证可布通性。几何试算不发出路由许可。
- 高密度存储接口把本版 dimensionKey 记入 layoutReview.placementKey。quality.modules 覆盖接收脚与端接脚，给出依据和 maxMm。多负载指定 layoutReview.terminationEnd[网名]。layoutReview.decoupling[位号][电源网] 含 cap、maxMm 和 evidence。技术限值来自器件资料和本轮预算。
- 对同版运行 plan、solve、ready，最后用 `node tools/design.mjs checkpoint 决策.json 装配快照.json --state 账本.json --visual 复核.json`。复核记录含同版 placementKey、assemblyDigest、passed 和 source。先不带 --visual 取指纹和缺项。按实际图面记录。只有指定停点、同版检查和目视记录均通过才有 canStop。独立任务耗尽且确实需要客户端操作时合并说明，保留 INCOMPLETE。不得跨过用户指定的停点。
- 同步识别 Component.Pads 与 Via 同一归属的封装孔。首次空板导入有已受理回执、源和器件身份一致、仅新增板框与封装孔时，二次回读后记录差异，不重发。缺回执、源变化及已有铜变动留在恢复流程。
- 装配按 OBJ 材料组和位号顺序核对。MODEL_UNCOVERED 先核型号、封装和真实模型绑定，重新导出核对数量。缺件不借用相近料号模型。MODEL_ORIGIN_UNVERIFIED 的包围盒只供定位。非对称模型按独立机械资料在 quality.modelOrigins[位号] 记录 footprintUuid、manufacturerId、同版 modelDigest、source 和局部坐标 offsetMm 两元素数组。校准只影响模型归属判定。丝印依据 Gerber 实际笔画定位。异形阻焊保守包围框触碰需进一步核实，封装自带孔仍检查钻孔表、钢网、焊盘与工艺。

## 专项库与当前任务

[八个专项库](specialists.md)直接随包提供。已有引擎报告时先读 library.choices、observations、warnings 和 guidedExpansions，按需查询一个案例。准备试排时可先查 schematic、placement 和 copper。已有网络和叠层后，guide 的 library.module 选明确模块，例如双片存储器用 ddr3-dual。分层提示只调整等代价通道的探索顺序。Q0 留给拓扑，Q1 有线但可能不完整。缺资料、工艺待核或不匹配都可继续按实际工程试算，不为查库撤线、重画或清账本。

## 局部恢复

先按[连续执行与自动门禁](continuous.md)区分技术核验与用户决策。只要本轮任务涵盖下一阶段，助手在门禁通过后自行推进，明确约定展示后等待的情况除外。

**先看当前对象。** 离线计划可以先做。写入返回不明时先核对身份与现场差异。要求完成布局布线或全流程且技术核验通过时，登记原任务、检查结果和范围。用户明确要求先看图、实际范围变化或缺少设计决定时再问。建板、切页、确认导入本身不授权清板或整板自动布线。

1. **先试关键出口。** 试摆后尽早运行 plan、analyze、solve，装配导出耗时或丝印还在整理时也能离线验证。以关键脚、实际开窗和回流为准。移动器件后重算由坐标生成的障碍。矩形板框 R 的上边是 Y，底边为 Y 减高度。开孔分开核对，复杂轮廓另按制造图复查。
2. **带着结果继续。** 差分先确认源脚、实际负载、引出段及预算。solve 优先同步试算兼容的两条通道，必要时交换领线或在预算内局部重排，保留阶段预算。每项都进入调度，组内剩余额度不足时继续检查其他组。按 coverage、failures、reports、untried 和 followUp 复核。需要定向排查时，仅在旧版兼容命令 pcb-work joint 的 --input 中用 `{"inspect":["组内正线网名或单端主干名"]}` 加上原试算参数定向验证。普通独立网随时可 probe。INSPECT-ONLY、PROBE-ONLY 与失败报告仅供定位，不能当作下发凭据。调局部通道后重用原账本。
3. **受限的独立网络。** 整个队列尚未就绪时，若另有完全独立的普通两脚单网，可在其 routingPlan.groups 项写 independent 为 true，并给此组及每个待解的高速或主干组标出实际 box。关键组的 box 要包含各自焊盘与所有预留通道。工具仅认可主层、无孔、全程在框内、与所有保护框分离且 probe 成功的支路。按 ready 或质量摘要的 independent 列表确认对应网，再 survey、branch 同一参数，核验匹配指纹并按正常流程单支路提交。全板状态仍为未完成。其余支路继续按完整联合队列验证。不得为抢占通道而虚设边界。
4. **返工和超时。** 先读分组余量，再调整局部网格、出口、走廊或允许层，禁止靠重复命令耗尽预算。真实几何没变化时，单改上限可能命中缓存。桥接导出按块传输，采集失败先继续独立工作。Python 无法启动时检查 CLI_EDA_PYTHON 和运行环境，不能把导出缺失当成模型配准例外。
5. **分阶段报告。** 查看 pending、requests 和阻断对象。丝印记录为制造前待办。特定模型配准缺测按[授权方法](pcb-quality.md#测试板暂记)处理。真实干涉、错网和普通焊盘压孔仍需实修。查单项可用 `node tools/policy.mjs explain SILK_OPENING routing`。正式结论以现场复核为准。

## 开始设计

先区分当前任务是离线参考、直接编辑活动页，还是沿用已有原理图做 PCB。一个仓库可以连续处理多个项目。

| 任务 | 入口 |
|---|---|
| 查模块库、经验库、规划、离线检查 | 直接运行专项命令，不需要连接 EDA |
| 明确要求新建 EDA 工程 | [工程初始化和自动分页](project-flow.md) |
| 直接编辑用户打开的原理图或 PCB | `node tools/workspace.mjs bind` |
| 从已有原理图建立或接续 PCB | [同工程画板](#同工程画板) |
| 恢复已有工程 | `node tools/workspace.mjs status` 查看上次记录，`identify` 核对实际活动文档 |

只有一个目标会话时，工具可直接识别。多窗口用 `node tools/sessions.mjs` 查看会话 ID，在命令中传入 `--session SESSION`。不确定时由用户指定目标。示例中的大写 ID 换成当前实际值。已有工程首次以用户打开的工程和活动页定位，同图册及已核实 PCB 通过专用入口切换。禁止改挂文档。

### 同工程画板

4.4.1 优先使用[同步入口](project-flow.md#同步网表)。全图通过且任务含转板时执行一次 pcb-sync --from-schematic --parts 本轮选型.json --apply。允许建板时加 --create-if-missing。工具已处理下列建板、切页和同步步骤，不要再重复执行。仅需单独建板、检查归属或恢复时分步调用。

[通用提示词](current-pcb-prompt.md)适用于已有原理图，缺少 PCB 或已建 PCB 都能开始。

1. 在原理图的任意有效页面上执行 `node tools/workspace.mjs from-schematic --create-if-missing`。若只需查找现有 PCB，去掉创建参数。命令记录当前会话、工程、原理图和 Board，等画布一致后导出整份原理图的逐脚网表。记下输出中的 `directory` 和 `out`。
2. 工具核对 Board 与 PCB 目录。已有关联就沿用，确认缺少时只创建一个 PCB。新板必须回读实际归属。工程树不一致、归属不唯一或创建结果不明确时，保留现场并报告，不能反复新建。单纯需要新 PCB 不得移动、重画或删除原理图。
3. 自动打开返回的 PCB 页并绑定，执行 `node tools/workspace.mjs use-pcb` 和 `node tools/eda-selfcheck.mjs --status`。这一步对照同一个工程、Board、原理图及 PCB 的身份。若已经在正确目标页，直接复核。
4. 已在 PCB 时用 node tools/pcb-sync.mjs --parts 本轮选型.json --apply 清点并同步。单独清点可用 pcb-snapshot --inventory。按[导入说明](continuous.md#导入前清点)核同板身份与同步范围。重新核对器件、封装、焊盘和逐脚连接，未刷新时先回读，不要重复导入。
5. 使用用户的机械及电气约束，按[布局和叠层](#布局和叠层)开展工作。原理图转 PCB 时保持源图只读。用户另行要求修改原理图时，先明确变更范围，重新绑定原理图工作页，完成后重新核对网表和关联板。切页、建板和导入均不代表已经确认布局。

### 项目目录与续作

- 首次 `bind` 或 `from-schematic` 自动准备项目目录，可用 `--name 项目名` 指定已有目录或新目录。需要先整理离线资料时可选用 `node tools/workspace.mjs init --name 项目名`。项目文件、参考资料和快照可以按任务读取，无须清空目录。
- 直接编辑时可附加 `--kind pcb`、`--project 工程UUID` 和 `--document 文档UUID` 复核已知身份。更换工程需先识别并显式传入目标工程 UUID。现场操作开始前和返回后均核对实际目标。错页、换窗或身份变化时先停写，不能通过重新选择目标来掩盖未核实的变更。
- 恢复时查记载的 STATUS、决策快照、最新现场基线与布线账本。旧记录未提供可靠写入目标时重新核实活动文档，直接运行对应的设计入口。保留已完成的布局和布线，不重新设计已验收区域。
- 如需在已绑定 PCB 时回读关联原理图，核对同一 Board 的原理图页 UUID 后直接执行 `node tools/workspace.mjs netlist --document PAGE_UUID --out 新网表.json`。工具自动切页读取并返回原 PCB，核对现场。
- 项目输出建议放在 `Projects/<名称>/`。文档示例路径可替换为工作区内对应资料路径。保留输入、版本与修改前快照，禁止覆盖工具源码、配置和原始资料。发现信息不足时记录缺测并继续可做的部分。

### 案例、经验与发布

`node tools/knowledge.mjs summary` 查看实际数据集。正常检索优先使用本机模块库，未安装本机库时自动加载公开脱敏模块库。加 `--public` 指定发布案例，加 `--demo` 查看合成示例。原理图 `sch-layout.mjs search` 与 `focus` 使用相同规则。重点核对模块、网络、封装和工艺条件，不将检索命中视为目标设计验收。

本机经验可离线检索和复核。用户提供的工程、资料或记忆仅作参考。新资料在获准后建库。发布仅收录[清单](../tools/github-files.json)文件，使用 `npm run pack:github` 生成并验证压缩包，保留本机私库、工程、令牌与日志在本地。

### 先判用途再脱敏

从授权资料读取原始引脚与网络，先按器件、封装、脚表和周边连接匹配。匹配不足时用技术网名初筛，无法判断的留待核实。公开库只输出固定类别、公开案例编号、证据等级和数值统计。已确认 [TPS650864 引脚表](https://www.ti.com/lit/ds/symlink/tps650864.pdf#page=6)对应的六个开关网络定义，以及 [SN75DP159 引脚表](https://www.ti.com/lit/ds/symlink/sn75dp159.pdf#page=8)对应的十个供电定义。用途匹配不能说明面积或负载合格。

```powershell
node tools/knowledge.mjs specialists bus --module ddr3-dual --layers 6 --tech through --limit 1
node tools/knowledge.mjs summary --public
node tools/knowledge.mjs search DDR3 --bga --grade Q1 --limit 3 --public
node tools/knowledge.mjs profile '双片 DDR3 存储模块 · 焊盘扇出' --public
node tools/pcb-copper.mjs cases --role switch --limit 2
```

| 等级 | 可用证据 | 使用条件 |
|---|---|---|
| Q0 | 未见带网走线 | 学习拓扑或试摆，不能学习实际走线路径 |
| Q1 | 有带网走线 | 观察几何、层与出口，可能只有局部扇出 |
| Q2 | 完工已核 | 须同版全板连通、网表与制造完整性证据 |
| Q3 | 规则已核 | 在 Q2 上补齐对应工艺规则与 DRC 结果 |
| Q4 | 样机已核 | 在 Q3 上补齐对应硬件版本与实测报告 |

当前自动导入只签发 Q0、Q1。后三档留给有独立验收依据的后续案例，原板标签、覆盖率或自填通过不能提级。grade 针对案例证据，stage 区分摆位、有走线、有走线与铺铜定义。byLayer 给出实际层的方向、长度和用途统计。bgaPinCounts 是候选球阵脚数，gridInferred 表示按脚号推断的器件数。bgaNetViaEnds 统计相关网络上与线端同坐标的过孔点，不能当作已验证扇出。只读取当前模块的 profile，最多查看三个版本，跨版本按内容去重。

## 原理图

1. 读[出图](../.dsh/skills/schematic-drawing/SKILL.md)和[模板](../.dsh/skills/schematic-page/SKILL.md)。需要批量分页时按[分页清单](project-flow.md#分页)操作。单页示例中，按实际目标页名运行 `node tools/sch-page.mjs ensure --name P4`。STATUS 已登记时追加 `--uuid 原页UUID`，缺失或不一致时工具拒绝创建。返回 REUSE 就沿用该 UUID。只在新页确实缺失且属于任务范围时加 `--create`。之前已记录 UUID、突然缺页、同名、创建超时或 CHECK_NAME 时先核对清单并恢复原页，禁止重新创建。ensure 自动聚焦已有或新建的目标页。已知 UUID 用 node tools/workspace.mjs focus --document 页UUID。不得借临时图页、改名、复制、删文档或分批清图来重画。
2. 在选择样本和第一次试排前留好标注。位号必显。阻值、容量、电感、晶振频率必须能从图面读取。IC 完整型号可放在同一分区的真实标题。不能仅靠 BOM、隐藏属性或普通说明代替。Name 绑定 Value 或 Manufacturer Part 时保留可见。库缺字段应核实并冻结真实属性。电容使用 C 类位号，已有位号调整先同步全页引用、网表、BOM 和 PCB。供应商编号等冗余字段按需要显示。
3. 每个符号的 labels 填实际文字和外框。标题与显示值按真实字号量取。冲突先动标注锚点、旋转文字、错开支路，再局部调器件或扩展获准的分区。不得隐藏必要属性、缩小到不可读、整页清除。标题栏、标注、电气和可读性优先于覆盖率。示例数值只用于离线演练。
4. 当前页选型与版式单独保存。多单元按画布实例的脚号、坐标匹配 Source 几何。无法唯一匹配时保持缺测，避免按整个封装误判。多页项目每页运行下列流程。最终 sch-gate 的 --intent 给同原理图完整逐脚意图，--parts 和 --layout 给当前页，--pages 只检查清单数。每页报告保留 UUID。逐页完成后复核全网表和最终 SVG。

```powershell
node tools/sch-export.mjs 模板.svg
node tools/sch-layout.mjs plan 输入.json --template 模板.svg --intent 本页意图.json --parts 本页选型.json --out 方案.json --svg 预览.svg
node tools/sch-layout.mjs capture --out 现场.json
node tools/sch-layout.mjs parts 现场.json --parts 本页选型.json --layout 方案.json --partial
node tools/sch-layout.mjs check 现场.json --layout 方案.json --intent 本页意图.json --parts 本页选型.json --svg 现场.svg
node tools/sch-gate.mjs --layout 方案.json --intent 全图意图.json --parts 本页选型.json --pages 8
```

页数换成实际值。现场.svg 在保存、屏障、重开和同版采集后导出。每轮使用新的输出名。任何一页自动检查未通过，保留该页并查明原因，其他已通过页继续冻结。

## 页面返工

先读[原理图局部修复](../.dsh/skills/schematic-repair/SKILL.md)。冻结原页 UUID、框线、标题、其他器件和线组 ID。记录问题位号、目标、失败项和修复前后证据。仅标注问题先调文字。出现越框才检查标题栏和盒子模型。选型、浮脚、DRC、工具缺测各走自己的修复路径。在各自原页用 route-nets 的 --replace-id 按线组 ID 定点预演。完成后用新快照复核。

```powershell
node tools/sch-layout.mjs repair 方案.json --snapshot 修改前.json --only C1,R2 --intent 本页意图.json --parts 本页选型.json --out 建议.json
node tools/sch-page.mjs compare 修改前.json 修改后.json --only C1,R2 --wire 单个线组ID
```

只指定实际改动对象。比较用于移动已有器件、标注或修改单个同网线组。不得借它新增、替换元件或改变网表。SCOPE-ONLY 还要跑逐脚比对、门禁与图面复核。NO-CHANGE、同因无改善或回读缺测时停止同一写法，先做离线诊断，保留最近一次可用结果。--reflow 仅用于尚未落图的无锁新稿。用户明确要求重新设计时另存新方案并保留原件。

## 布局前规划

1. 先按[布局和叠层](#布局和叠层)确认实际板框、逐脚网络、板厂叠层和约束。导入和层数检查后、首次试排前读 [pcb-pouring](../.dsh/skills/pcb-pouring/SKILL.md)。将铜区决策写在同一份 `--stack`，禁止让多个副本分别控制布局与布线。
2. 只查当前功能区。用 `cases` 看至多三个相关轮廓，需要时才用 `show` 看单条边界。查询无命中按器件手册、板厂能力与工程约束继续，记录缺少先例。禁止从网名猜额定电流，禁止因查不到案例清线或回退。
3. `plan` 生成 DRAFT，保留已有字段，提示可用锚点和待决定网络。核对真实引脚用途，补齐 [铜区决策字段](pcb-copper.md#决策字段)。原草案的空值不能签核。下列命令在仓库根目录运行，文件名替换为项目内的实际路径。

```powershell
node tools/pcb-copper.mjs cases PMIC --limit 3
node tools/pcb-copper.mjs rules --role power
node tools/pcb-copper.mjs plan 导入.json --stack 叠层.json --out 铜区草案.json
node tools/pcb-copper.mjs check 导入.json --stack 叠层.json --stage plan
```

4. 把核实的草案合回叠层决策后再执行最后一条。OK 后用 `node tools/pcb-plan.mjs place 输入.json --snapshot 导入.json --stack 叠层.json` 试排。先给关键开关回路、供电及热扩散、安静采样与连续参考面留空间，普通信号后排。对已有工程只复核受影响区域。草案、失败与缺测均允许离线分析，待解决项不得带入确认和写线。
5. 试排后先按[可布通性](#布局可布通性)核对出口与分层，再执行 `pcb-quality.mjs --partial`，已包含 placement 检查。队列确认、survey 摘要、逐支路预检与局部门禁共用该决策。检查失败用 `node tools/pcb-copper.mjs why RESERVED` 按实际代码查一条修复路径。参数或布局有变化时更新快照和队列，保留原账本。

## 布局和叠层

- 读[布局](../.dsh/skills/pcb-placement/SKILL.md)。未指定的新板先评估双层，既有板用实测。铜层 ID 由设备回读，1、2 表示顶、底，不能把 ID 当作物理层序。双层可默认顶底 GND 覆铜。多层必须显式填 returnPath、逐内层 layerRoles 和 [physicalSpec 示例](../examples/pcb-local-stack.json)。多参考面另在 copperPlan 登记每层网络和锚点。
- physicalSpec 从板厂叠层表取得。按顶到底排列 order、copperUm 和介质列表 dielectricMm。板厚 totalMm 与公差 toleranceMm、foilToleranceUm、dielectricToleranceMm 须与板厂定义一致，记录 evidence。核对是否含阻焊。不得把编辑器缺省值抄为目标。双层若有板厚或铜厚要求也填写该表。
- 多层、密集器件和关键电源需 quality.modules.links。按[质量字段](pcb-quality.md)登记实测脚对。手册上限不可用 measureOnly 覆盖。layoutReview.powerEvidence 记录输入去耦、自举、SW、FB、基准和回流依据。BGA、CSP、LGA 及至少 64 焊盘的 U/IC 自动列为密集器件，其他需专项检查的位号填入 layoutReview.denseRefs 数组。layoutReview.escapeEvidence 记录密集器件的出口及回流孔。数据组另填 layoutReview.orientationEvidence、highSpeed.groups。网名特殊或主控不明确时用 layoutReview.dataNets 和 source 指定位号。比较 orientation 的距离、交叉数与其他约束，仅供几何取舍。
- 先核对全部机械约束、装配、丝印和禁孔，缺测不能作为通过。以电源关键脚与主控出口为锚点，先比较主控朝向、存储器顺序、时钟和端接，再排普通外围。输入旁路、自举电容保持局部紧凑，SW 预留短路径，反馈远离开关节点，EN、指示和低速控制后排。普通器件的增距要求不能直接套用到关键回路。
- 布局确认前冻结 stack.widths、时序、回流、铜区与依据。换料、布局、工艺或决策变动后重核受影响项并更新进度队列，保留历史。确认后首份 survey 读取通过质量检查的 --assembly 快照。

## 布局可布通性

普通双层板且无球阵、差分及多负载主干、未启用 routingPlan 时沿用简明流程。多层、球阵或差分板使用[分层规划工具](pcb-routing-plan.md)。在试摆快照上先 plan，再核实候选并合入同一份叠层决策。用 solve 一次处理联合队列、字节组和其他关键组代表支路。检查 ready.pending，仅对缺失组补充探针。保留同一账本，禁止用多个脚本重试。

```powershell
node tools/pcb-work.mjs plan 布局.json --stack 叠层.json --out 分层草案.json
# 规划已就绪可直接 solve。只想诊断时用 analyze，无需账本
node tools/route-engine.mjs solve 布局.json --stack 叠层.json --state 项目.route-state.json --out 试算报告.json
node tools/pcb-work.mjs ready 布局.json --stack 叠层.json --state 项目.route-state.json --out 试算复核.json
```

第一条只生成草案，执行第二条前补齐组别、允许层、参考、孔和预算。若已有正式规划，直接复核。solve 已包含出口、联合布线与代表探针。按报告的 joint、probes 和 ready 排查。不要为同一结果重复跑 joint 或重置账本。无解仅表示当前局部候选受阻，调整出口、通道或局部摆位，保留其他组。ready 通过后运行装配与铜区检查，展示整板和局部，按本轮任务与技术证据记录确认。超出原要求或明确约定先展示时再集中询问。确认队列带同一 --state。只在确认后创建正式 survey。分层建议、扇出和试算都不会改板。

## 布线

重新读[通道](../.dsh/skills/pcb-route-planning/SKILL.md)、[布线](../.dsh/skills/pcb-routing/SKILL.md)和涉及的[高速组](../.dsh/skills/pcb-high-speed/SKILL.md)。双层优先同层直达。多层先分配可用信号层、参考和回流，先留 BGA 出口、字节组和差分通道，再在允许的集合中试算。不得固定顶层，也不为满足层数指标强制换层。板厂参数、开窗与禁孔由本工程提供。

```powershell
node tools/pcb-plan.mjs stack 叠层.json --snapshot 布局.json --partial
node tools/pcb-quality.mjs 布局.json --stack 叠层.json --partial --state 项目.route-state.json
node tools/pcb-work.mjs survey 布局.json --stack 叠层.json --state 项目.route-state.json --out 通道.json
# 有 routingPlan 时首选本地引擎，自动取联合队列或一条普通飞线。以下三条每次只执行一条
node tools/route-engine.mjs next 布局.json --stack 叠层.json --state 项目.route-state.json --out 候选.json
# 兼容入口。有联合队列用 next，显式普通支路才用 branch
node tools/pcb-work.mjs next 布局.json --stack 叠层.json --state 项目.route-state.json --out 候选.json
node tools/pcb-work.mjs branch 布局.json --stack 叠层.json --input 分支.json --state 项目.route-state.json --out 候选.json
node tools/pcb-commit.mjs 布局.json --stack 叠层.json --state 项目.route-state.json --input 候选.json
node tools/pcb-work.mjs stats --state 项目.route-state.json
```

1. 普通双层板在首次 survey 之前没有账本，可从上方质量命令去掉 --state。survey 无 --state 只诊断。正式试算与重试共用同一份账本。每轮只选一个分支。坐标和宽度单位为 mil。跨层须有 viaKeepouts、孔径、外径和回流方案。只允许使用经验证的信号层。旧 route、batch 仅作外层离线比较。
2. SEARCH 且 attempts 大于零才算一次新试算。CACHE、BUDGET-STOP、复跑检查和改文档均不能报告为重试。记录 stats 增量、网名、触发原因和实际改变。顶层受阻先看附近的占道线、关键脚和禁布包络。按 untriedLayers 核对本轮尚未尝试的信号层、参考面与可用出口。局部失败不能推断整板不可布。同一支路三次完整策略失败或耗尽预算就改真实出口或局部布局。按[局部变更](../.dsh/skills/design-change-control/SKILL.md)比较前后快照，禁止清板、重置账本或改写脚本绕过。
3. PREVIEW、PRECHECK-ONLY 都不写板。手工路径也要单支路检查。经确认且核对机械边界、阻抗、回流、禁孔、线宽、成组耦合和本次范围后，给 pcb-commit 追加 `--apply --out 新快照.json` 提交一条已核验分支。首件后每批不超过五件，逐批回读。失败先读部分变更。禁止直接脚本写线和下孔，桥接不接受内置自动布线或路由导入。工具不能隔离任意外部代码。
4. 新快照重新 survey，沿用账本。布局和决策未变可复用装配基线。工具核实写入、保存和回读后才沿用先前的布局试算证据。外部变更铜图元后按当前飞线重核。布局试算不能代替新增走线和过孔的现场检查。运行 `node tools/pcb-gate.mjs --partial --stack 叠层.json --state 项目.route-state.json`，完成后保存重开，去掉 --partial 复核。部分检查不豁免间距和角度。区分 DRC 分组、违规明细、实际飞线和未通网络数。平面与孔冲突按层和通孔对象定位。
5. [局部比较和高速字段](release-2.5.md)沿用。铜区按[本版复核](#铜区验收)。叠层缺测时 audit 仍报告可测的几何和间距，禁止进入试算和写板。逐层验证平面、载流铜、热节点及独立采样。检查同版 Gerber、装配、网表与规则后再进入[交付](../.dsh/skills/release/SKILL.md)。

## 铜区验收

先查每条剩余飞线的归属。按计划落实局部供电、散热及参考区，重算铜区，核实际优先级、热连接及避让。保存重开后采集同一版制造文件。任何涉及层、规则、板框、器件、线孔或铜区的改动都会使旧证据失效。

```powershell
node tools/pcb-snapshot.mjs 重算.json --assembly --stack 叠层.json
node tools/pcb-copper.mjs check 重算.json --stack 叠层.json --stage final --out 铜区复核.json
node tools/pcb-gate.mjs --stack 叠层.json --state 项目.route-state.json
```

`pcb-work.mjs audit`、完整 `pcb-quality` 与现场完整门禁已集成终检。同一快照直接看 gate 或 audit 中的 copper 即可，无须重复跑专项。单独 check 用于排障。单项 OK 仍需全板网表、DRC、打样与工艺审查。状态记录按网络、层、失败码、实测与目标、局部修正及 Gerber 摘要填写。查看[方法与边界](pcb-copper.md#制造证据)。

## 升级与发布

维护者先读 [UPGRADE](../UPGRADE.md)。保留原工程、现有页和已有账本。沿用已有 叠层、铜区和 routingPlan，差分与多负载板补齐脚位、拓扑、间距和预算，重新采集布局、复核受影响组。增加资料后依次运行 `python -B -X utf8 tools/learn.py`、`python -B -X utf8 tools/export_public_library.py --install`、`node tools/build-copper.mjs --install`。检查脱敏结果再运行 `npm run pack:github`。公开包解压后直接检索，不需要本机库。
