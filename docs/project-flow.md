# 4.4.1 从新工程到 PCB 网表

适用于 DSH V4.1 Flash。先运行 `node tools/workspace.mjs status`。明确要求新建 EDA 工程时执行第一节，已有工程从当前图页开始。已绑定且只需续画 PCB 时沿用原状态，不反复导入。命令示例中的工程名、会话、页名、UUID 和文件路径均换成本轮实际值。

## 新工程

```powershell
node tools/project-create.mjs --name DDR3-Single --apply
node tools/workspace.mjs status
node tools/workspace.mjs identify
```

- 现场需要桥接和支持工程管理 API 的空闲会话。工具按配置定位唯一会话，多窗口时可传 `--session 会话ID`。用 `node tools/sessions.mjs` 查看可选 ID。仅在没有可确定的目标时询问。默认个人根目录，已指定团队或文件夹时传 `--team UUID`、`--folder UUID`。不加 `--apply` 仅预览。已有工程用原本的 bind。workspace init 只准备本地输出目录。
- 首次执行使用独立的空输出目录。先检查会话和已有锁定，再创建工程、记录 UUID、打开该工程并等待工程树、创建 Board、复用自动生成的原理图和首页，确无首页时才补一张。核对归属后激活并绑定，实际结果在 Projects 下本次目录的 project-create.json。此后再准备 STATUS 和选型表。若用户指定原理图或布局停点，绑定后按[连续执行](continuous.md#验收点)登记。客户端随 Board 初始化的空 PCB 不代表已允许导入。
- [创建工程](https://prodocs.lceda.cn/cn/api/reference/pro-api.dmt_project.createproject.html)只产生工程实体。[创建 Board](https://prodocs.lceda.cn/cn/api/reference/pro-api.dmt_board.createboard.html)采用无参数方式自动建立关联。[打开工程](https://prodocs.lceda.cn/cn/api/reference/pro-api.dmt_project.openproject.html)可能造成未保存的变更丢失。有其他工程、活动文档、加载中状态或固定目标冲突时保留原现场，换用已核实的空闲会话。不要关闭原工程或自动改写本机配置。
- 继续同一任务时使用相同参数。已有完成回执返回 REUSE，不自动重开或覆盖当前绑定。已知工程 UUID 的中断按回执复查。若创建工程时丢失 UUID，核实客户端中已落地的工程并按已有工程处理。禁止换名重试、遍历历史工程或删除已有工程。遇到 .lock 先查是否仍有同一命令运行，原操作和现场未核实前勿清锁。

## 分页

```powershell
node tools/sch-page.mjs list
node tools/sch-page.mjs batch --names "P1,DDR3,电源,启动接口" --create
node tools/sch-page.mjs ensure --name DDR3
node tools/sch-page.mjs rename --uuid 页UUID --name DDR3接口
```

- 只对直接绑定的原理图执行。先查看首页和实际清单，按任务规划页名。首页可直接复用。需要改名才调用 rename。新图页使用 [createSchematicPage](https://prodocs.lceda.cn/cn/api/reference/pro-api.dmt_schematic.createschematicpage.html) 后等待工程树并核对名称和归属。batch 保持原页，逐页返回 UUID。ensure 与 rename 默认激活目标，加 `--stay` 保持当前页。
- 同名复用，按 UUID 恢复时使用 `ensure --name 页名 --uuid 页UUID`。已登记 UUID 消失或改变时先检查。CHECK_NAME、PENDING 或超时先 list，比对页回执中的 prior 与新增页，唯一确定时按 UUID 补改名。禁止删页重建。局部修复仍用原有 compare、repair 和逐页复验。
- 每页独立验证，最后合并全部页面意图做全图逐脚网表、DRC 和导出复核。只读原理图转板阶段不改页。如用户授权继续修改源图，先核对活动图页后重新直接绑定，完成后重新核对下游同步。

## 同步网表

先按[立创库选型](parts-3d.md)复核初选和替代料。同步时复用带 modelEvidence 的选型表。网表一致后检查 placed、modelPending 和 verifyImport，保留回执并复验装配。

全图检查通过且本轮包括建板时，从已绑定的原理图页运行下列一条命令。选型 JSON 与 pcb-preflight 的按位号记录相同，提供实际的 footprintUuid、manufacturerId 等字段。已有板直接复用。仅同步现有板时去掉 `--create-if-missing`。

```powershell
node tools/pcb-sync.mjs --from-schematic --create-if-missing --parts Projects/DDR3-Single/parts.json --apply
```

这条命令串联 from-schematic、use-pcb、临时回读同图册网表、返回 PCB、十类图元清点、差异核对、按需导入和回读。已在关联 PCB 时可直接用以下命令。第一条仅核对，第二条在任务要求同步时使用。加 `--out 本轮新文件.json` 保存完整报告。旧工作区缺来源页记录时传 `--page 同图册页UUID`。只做 PCB 直接绑定且缺少关联记录时，先从该板的原理图按[同工程画板](release-4.4.md#同工程画板)核实。

```powershell
node tools/pcb-sync.mjs --parts Projects/DDR3-Single/parts.json
node tools/pcb-sync.mjs --parts Projects/DDR3-Single/parts.json --apply
```

| 结果 | 下一步 |
|---|---|
| MATCH | 当前逐脚一致，跳过写入。检查 partsVerified 和 pending。 |
| INITIAL | 当前清点为空。客户端明确支持 force、同一会话有本轮新板回执且首次导入时，才可追加 --force-supported。默认普通导入。 |
| INCREMENTAL | 新增器件或未锁定且不触及已有铜的改网。用普通导入，交给编辑器处理差异，随后核对已存在器件与铜。 |
| MODEL_REVIEW | 新增位号缺模型绑定或身份冲突。逐项核对 review，复用其他位号后再同步，指定料保留依据。 |
| NEED_PARTS / INCOMPLETE | 助手先复用本轮选型表、补查封装和缺失焊盘，避免把缺测当成变更。 |
| PROTECTED | 核对删件、锁定、原有走线、封装型号与未归属焊盘。先做不受影响的工作。需要覆盖已有设计时再集中询问。 |
| REFRESH | 写前现场有变化，本次未发起导入。刷新清点和计划。 |
| RECOVER | 检查同板回执和客户端状态，原参数重跑只核对，不重复导入。明确收到取消结果且原板及网表都没有变化时可单独用 --ack-cancel 核销，核销不触发导入。 |
| SYNCED / RECOVERED | 已核对逐脚网络和保留项。复核装配、保存回读并重新获取快照、门禁和 survey。 |

[官方 importChanges](https://prodocs.lceda.cn/cn/api/reference/pro-api.pcb_document.importchanges.html) 的签名与备注对 force 的描述存在差异，按已安装版本核实。不要推测参数支持或对已有 PCB 强制全量导入。普通导入可能出现客户端原生确认框，只有实际需要时才请用户处理。导入工具不逐条改写网络，不代替保存、布局确认、DRC 或制造验收。若缺选型表，逐脚一致也保留型号与封装待核。
