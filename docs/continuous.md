# 连续执行与自动检查

普通料由助手自主初选、查库、试样和复验。按 recovery 依次处理，失败写明原因再试下一料，查库暂缺保留原选。多项满足原要求时自行择优，独立项继续。已有设计先核等效与授权。只在确需改变用户要求、指定料或锁定成果时合并提问。

DSH V4.1 Flash 按本轮明确要求完成工作。已要求绘制原理图并完成 PCB 或已要求布局布线时，阶段间的技术复核由助手完成。用户只要求审查、试排、只读或先展示时，保持该范围。不要要求用户逐步重复“继续”“跑门禁”“去切页”或“确认这一网”。

## 验收点

从用户本轮要求提取停点。绑定正确目标后，只有明确的分段验收需要额外登记。下表是三种独立情形，每次只执行与用户当前指示相符的一行。参数中的示例换成实际指示。正常全流程无需先设停点。

| 本轮要求 | 执行入口 |
|---|---|
| 原理图完成后先给我检查 | `node tools/workspace.mjs task --until schematic --instruction "原理图完成先给我看"` |
| 布局结束后先停，等我检查 | `node tools/workspace.mjs task --until placement --instruction "布局后等我检查"` |
| 用户已经看过，明确继续布线 | `node tools/workspace.mjs task --until routing --instruction "继续布线"` |

- workspace status 的 scope.review.until 跨进程、跨同图册页面生效。指示文本仅用于核实输入非空，本地只保存停点，原始授权按本轮 STATUS 记录。续作先查现有要求，不重复索要许可。用户已明确下一阶段时再按该指示更新，旧记录、测试或示例不构成新范围。
- 原理图停点保留切页、局部修复和检查。单页通过读取 NEXT_PAGE_OR_MERGE，剩余页继续。所有页完成后核全图网表、DRC、逐页 SVG，再展示。此前不进入 from-schematic 和 PCB 阶段。
- 布局停点可建板、试排、改摆位、离线规划和检查。核实装配、板框、铜区计划、必要的 solve 与 ready 后展示。未得到后续指示时不执行正式 confirm，不落线孔或实际铺铜。routing 只解除本轮停点，所有归属、技术预检和现场回读照常执行。
- 工具的 followUp 指明下一步。REPAIR_LOCAL、COLLECT_EVIDENCE、REFRESH_SURVEY、READBACK、CHECK_PAIR_RUNS 和 CHECK_GROUP_BUDGET 都由助手主动处理。进度汇报后继续。REVIEW_AFTER_CHECKS 只在相应阶段证据完整后才展示。剩下的工作都需要改变用户要求、补充新授权或必须操作客户端时合并询问。若可行路径确已耗尽，说明已经尝试的策略、实测限制和未试项，不能仅凭一次退出码或一组失败停工。
- 本地控制器负责约束仓库的受控操作并提供下一步。它不启动模型、不监听其他编辑器，也不替用户完成目视验收。用户临时要求只读时立即限制为只读。

## 切页

- 要求新建时用[工程初始化](project-flow.md)，自动绑定后再 identify。已有工程首次用 status 和 identify 核对用户打开的工程，按任务绑定。已绑定且直接编辑图册时，用 `node tools/sch-page.mjs ensure --name P4 --uuid 原页UUID` 核对并自动激活。仅查清单可加 `--stay`。知道 UUID 时直接用 `node tools/workspace.mjs focus --document 页UUID`。缺少页面先查已有登记，禁止用新建替代切换。
- 从已有原理图画 PCB 时走 from-schematic，确认归属后执行 `node tools/workspace.mjs use-pcb`。在 PCB 侧用 `node tools/workspace.mjs netlist --document 页UUID --out 本轮新文件.json` 可临时切到同一图册读网表，随后回到 PCB。此过程不授予原理图写入权。
- 受控入口先核会话、工程、Board、图册和文档，再按 [打开文档](https://prodocs.lceda.cn/cn/api/reference/pro-api.dmt_editorcontrol.opendocument.html)、[激活标签](https://prodocs.lceda.cn/cn/api/reference/pro-api.dmt_editorcontrol.activatedocument.html) 和 [等待就绪](https://prodocs.lceda.cn/cn/api/reference/pro-api.dmt_editorcontrol.waitfordocumentready.html) 操作，回读匹配后才更新绑定。切页前结清待回执的写入。切页异常先 identify，已建页保留返回的 UUID。只有确实需要客户端操作才请用户处理。用户指定手动切页时沿用手动路径，不切换工程或改挂 Board。

## 谁来跑门禁

助手在每个相应阶段主动运行。依据 gate.status、blockers、findings、missing 和 pending 决定后续动作。只在输入变动时重做受影响的检查。工具调用成功、队列确认、试算完成、已保存、整板验收是不同结果。

| 时机 | 自动入口与补查 |
|---|---|
| 原理图连线保存 | route-nets.mjs --apply 自动运行 sch-gate。随原参数传 --parts 选型.json 和 --pages 页数，保留 --layout 及引脚意图。 |
| 通过其他方法出图或局部修改 | 主动用 sch-layout.mjs capture --out 新现场.json --layout 版式.json --intent 引脚.json --parts 选型.json。完整采集有导线、版式或意图时自动跑原理图门禁。仅阶段采样才用 --partial。检查各页及全图网表，保留目视复核。 |
| PCB 试排 | pcb-snapshot.mjs 新现场.json --assembly --stack 决策.json 自动检查叠层、装配与铜区计划。route-engine.mjs solve 同时提供 gate 和 followUp。联合候选就绪后还需看 gate，缺测先取同版证据。 |
| 进入正式布线 | 布局与阶段检查合格后，按原任务范围在 pcb-progress.mjs confirm 记录真实任务要求和技术依据，沿原账本 survey。记录中不能声称用户看过未展示的布局。明确要求先看图则等待该阶段决定。 |
| 每次提交 | pcb-commit.mjs --apply 保留原单支路预检、保存、回读差异及 DRC。剩余飞线为零时自动调用完整 PCB 门禁。已有 saved:true 而 gate 未通过时只补查或局部修复，不重放提交。 |
| 铺铜后或交付前 | 主动取得带 --stack 和 --state 的新 PCB 快照，零飞线时自动执行完整门禁。仍有飞线、通过其他工具修改或缺少同版结果时主动运行 pcb-gate.mjs --stack 决策.json --state 账本.json。保留 Gerber、制造工艺与独立复核，零飞线本身不能证明合格。 |

缺测先查本轮资料、实际库和回读，未通过先修局部并重验。不能把脚本退出码当作用户决定。非标准执行入口没有后台监听，使用这些入口时助手负责紧接着运行相应门禁。

## 导入前清点

从已绑定的原理图优先运行[pcb-sync 联合入口](project-flow.md#同步网表)。已转板时用 pcb-sync --parts 本轮选型.json --apply，程序自行清点和回读。单独排查时使用 node tools/pcb-snapshot.mjs --inventory 读取当前板的十类图元数量。NO_LISTED_OBJECTS 仅表明这些图元计数为零。清点不写板，不能作为完整快照。新建板在导入前没有焊盘属于正常状态。导入后再采集正式快照。

仅当本轮明确要求建板、本轮创建回执与同一 Board 的新 PCB 一致、当前确为空白且不存在待保留成果时，先查本机 [importChanges 签名](https://prodocs.lceda.cn/cn/api/reference/pro-api.pcb_document.importchanges.html)。本机明确支持 force 时可按该版本的非交互方式首次导入同板原理图。已有 PCB、归属变化、清点缺项或存在用户设计时保留原件，先核对差异，不强制全量导入。原生窗口确实出现且无法通过工具处理时再请求客户端操作。返回后复核导入结果、器件、焊盘与逐脚网络，结果未知先回读，不重发。

## 多页与常用操作

多页按当前页建立对应的版式、意图和选型。用 sch-layout.mjs capture --partial --out 新现场.json --draft 页草案.json 取得 origin.target，试排保留该身份。route-nets 按本页物理引脚执行，进入写入前冻结本图册页清单和可回读的其他引脚。保存前后核对非本页引脚未改变。SCHEMATIC-PAGE-PASS 只表示当前页，继续下一页。所有页完成后主动执行 node tools/sch-net-verify.mjs 第1页意图.json 第2页意图.json，传入全部页意图核对全图，重复脚号先核实多单元映射。逐页审查、整图核对与 DRC 缺一不可。

常规查库、放件、旋转、移动、改可见标注、重算铜区、保存、DRC 和读取导出数据均在已绑定目标内进行。eda-selfcheck --status 只取实际身份。等待就绪与画布缩放使用当前客户端已有的接口。板框按非铜层闭合 Polyline 处理，板框、丝印不要调用走线接口。输出由本地工具按项目路径保存。处理局部线组用 --replace-id，禁止借修复删页、清网、直接批删铜或重放结果未知的写入。

## 局部问题

- 当前支路失败先读具体阻塞、剩余预算及 independent，保留原账本和已通过成果。调整局部位置、出口或走廊后复算。有独立组先继续。未核实名义宽度、层跨或净距时不能自行放宽。若没有可行路径，报告已验证的具体矛盾与待改条件，避免询问“要不要继续尝试”。
- 换件先核选型记录、真实库、原理图与 PCB。属性或显示错误优先原位纠正。范围内未锁定且替换前后满足原要求、引脚与焊盘逐一相符、机械及电气条件已核实的唯一等效件可先修一件，保留恢复点与原有布线。验证后再处理同类。若原任务保持源图只读，保持这一限制。
- 可用 pcb-preflight.mjs --parts 选型.json --snapshot 布局.json --equivalence 对照.json 记录处理建议。对照项使用布尔值，inScope、uniqueMatch、spec、pins、polarity、pads、dimensions、assembly、nets 分别记录范围、匹配唯一性与核验项。另记 locked、specChange、fixedPart、destructive、sourceReadOnly、needsSource。输入仅作核对提示，不能代替原始证据、授权或实际写入。换件后核对 BOM、位号、原理图同步、逐脚网络、开窗、装配、连接、DRC 和受影响的布线。
- 确实要改用户指定器件、已定规格、接口、板框、工艺、只读源图或覆盖锁定成果时，只暂停受影响操作，合并需要用户选择的事项并给出具体建议。客户端原生对话框和独立的宿主工具审批仍按其实际要求处理。
