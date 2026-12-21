# CLI EDA 2.6.0 · DSH V4.1 Flash

> 归档版。执行时使用 [2.7 工作区及设计步骤](release-2.7.md)。

阶段切换、上下文压缩、会话恢复、切页后先读此页当前小节和相应专项，再取 STATUS 最后一条、冻结决策及最新回读。先比较工程、会话、文档 UUID 和文件对应版本。按用户指定范围工作。现场数据冲突时标明差异和缺测，暂停受影响的写入，继续其余检查。旧版说明仅作迁移和字段参考。

## 原理图

1. 读[出图](../.dsh/skills/schematic-drawing/SKILL.md)和[模板](../.dsh/skills/schematic-page/SKILL.md)。已打开目标原理图时，运行 `node tools/sch-page.mjs ensure --name P4`。STATUS 已登记时追加 `--uuid 原页UUID`，缺失或不一致时工具拒绝创建。返回 REUSE 就沿用该 UUID。只在新页确实缺失且属于任务范围时加 `--create`。之前已记录 UUID、突然缺页、同名、创建超时或 CHECK_NAME 时先核对清单并恢复原页，禁止重新创建。切页由用户操作。不得借临时图页、改名、复制、删文档或分批清图来重画。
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

先读[原理图局部修复](../.dsh/skills/schematic-repair/SKILL.md)。冻结原页 UUID、框线、标题、其他器件和线组 ID。记录问题位号、目标、失败项和修复前后证据。仅标注问题先调文字。出现越框才检查标题栏和盒子模型。选型、浮脚、DRC、工具缺测各走自己的修复路径。单页工程可用 route-nets 的 --replace-id 预览单组，多页工程在原页按 ID 定点编辑。完成后用新快照复核。

```powershell
node tools/sch-layout.mjs repair 方案.json --snapshot 修改前.json --only C1,R2 --intent 本页意图.json --parts 本页选型.json --out 建议.json
node tools/sch-page.mjs compare 修改前.json 修改后.json --only C1,R2 --wire 单个线组ID
```

只指定实际改动对象。比较用于移动已有器件、标注或修改单个同网线组。不得借它新增、替换元件或改变网表。SCOPE-ONLY 还要跑逐脚比对、门禁与图面复核。NO-CHANGE、同因无改善或回读缺测时停止同一写法，先做离线诊断，保留最近一次可用结果。--reflow 仅用于尚未落图的无锁新稿。用户明确要求重新设计时另存新方案并保留原件。

## 布局和叠层

- 读[布局](../.dsh/skills/pcb-placement/SKILL.md)。未指定的新板先评估双层，既有板用实测。铜层 ID 由设备回读，1、2 表示顶、底，不能把 ID 当作物理层序。双层可默认顶底 GND 覆铜。多层必须显式填 returnPath、逐内层 layerRoles 和 [physicalSpec 示例](../examples/pcb-local-stack.json)。多参考面另在 copperPlan 登记每层网络和锚点。
- physicalSpec 从板厂叠层表取得。按顶到底排列 order、copperUm 和介质列表 dielectricMm。板厚 totalMm 与公差 toleranceMm、foilToleranceUm、dielectricToleranceMm 须与板厂定义一致，记录 evidence。核对是否含阻焊。不得把编辑器缺省值抄为目标。双层若有板厚或铜厚要求也填写该表。
- 多层、密集器件和关键电源需 quality.modules.links。按[质量字段](pcb-quality.md)登记实测脚对。手册上限不可用 measureOnly 覆盖。layoutReview.powerEvidence 记录输入去耦、自举、SW、FB、基准和回流依据。BGA、CSP、LGA 及至少 64 焊盘的 U/IC 自动列为密集器件，其他需专项检查的位号填入 layoutReview.denseRefs 数组。layoutReview.escapeEvidence 记录密集器件的出口及回流孔。数据组另填 layoutReview.orientationEvidence、highSpeed.groups。网名特殊或主控不明确时用 layoutReview.dataNets 和 source 指定位号。比较 orientation 的距离、交叉数与其他约束，仅供几何取舍。
- 先核对全部机械约束、装配、丝印和禁孔，缺测不能作为通过。以电源关键脚与主控出口为锚点，先比较主控朝向、存储器顺序、时钟和端接，再排普通外围。输入旁路、自举电容保持局部紧凑，SW 预留短路径，反馈远离开关节点，EN、指示和低速控制后排。普通器件的增距要求不能直接套用到关键回路。
- 布局确认前冻结 stack.widths、时序、回流、铜区与依据。换料、布局、工艺或决策变动后重核受影响项并更新进度队列，保留历史。确认后首份 survey 读取通过质量检查的 --assembly 快照。

## 布线

重新读[通道](../.dsh/skills/pcb-route-planning/SKILL.md)、[布线](../.dsh/skills/pcb-routing/SKILL.md)和涉及的[高速组](../.dsh/skills/pcb-high-speed/SKILL.md)。双层优先同层直达。多层先分配可用信号层、参考和回流，先留 BGA 出口、字节组和差分通道，再在允许的集合中试算。不得固定顶层，也不为满足层数指标强制换层。板厂参数、开窗与禁孔由本工程提供。

```powershell
node tools/pcb-plan.mjs stack 叠层.json --snapshot 布局.json --partial
node tools/pcb-quality.mjs 布局.json --stack 叠层.json --partial
node tools/pcb-work.mjs survey 布局.json --stack 叠层.json --state 项目.route-state.json --out 通道.json
node tools/pcb-work.mjs branch 布局.json --stack 叠层.json --input 分支.json --state 项目.route-state.json --out 候选.json
node tools/pcb-commit.mjs 布局.json --stack 叠层.json --state 项目.route-state.json --input 候选.json
node tools/pcb-work.mjs stats --state 项目.route-state.json
```

1. survey 无 --state 只诊断。正式试算与重试共用同一份账本。每轮只选一个分支。坐标和宽度单位为 mil。跨层须有 viaKeepouts、孔径、外径和回流方案。只允许使用经验证的信号层。旧 route、batch 仅作外层离线比较。
2. SEARCH 且 attempts 大于零才算一次新试算。CACHE、BUDGET-STOP、复跑检查和改文档均不能报告为重试。记录 stats 增量、网名、触发原因和实际改变。顶层受阻先看附近的占道线、关键脚和禁布包络。按 untriedLayers 核对本轮尚未尝试的信号层、参考面与可用出口。局部失败不能推断整板不可布。三次同因失败或耗尽预算就改真实出口或局部布局。按[局部变更](../.dsh/skills/design-change-control/SKILL.md)比较前后快照，禁止清板、重置账本或改写脚本绕过。
3. PREVIEW、PRECHECK-ONLY 都不写板。手工路径也要单支路检查。经确认且核对机械边界、阻抗、回流、禁孔、线宽、成组耦合和本次范围后，给 pcb-commit 追加 `--apply --out 新快照.json` 提交一条已核验分支。首件后每批不超过五件，逐批回读。失败先读部分变更。禁止直接脚本写线和下孔，桥接不接受内置自动布线或路由导入。工具不能隔离任意外部代码。
4. 新快照重新 survey，沿用账本。布局和决策未变可复用装配基线，不能代替新增走线和过孔的现场检查。运行 `node tools/pcb-gate.mjs --partial --stack 叠层.json --state 项目.route-state.json`，完成后保存重开，去掉 --partial 复核。部分检查不豁免间距和角度。区分 DRC 分组、违规明细、实际飞线和未通网络数。平面与孔冲突按层和通孔对象定位。
5. [铜区、局部比较和高速字段](release-2.5.md)沿用。叠层缺测时 audit 仍报告可测的几何和间距，禁止进入试算和写板。逐层验证平面、载流铜、热节点及独立采样。检查同版 Gerber、装配、网表与规则后再进入[交付](../.dsh/skills/release/SKILL.md)。
