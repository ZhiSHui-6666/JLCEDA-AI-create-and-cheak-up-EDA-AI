# PCB 装配与布线检查 · 2.4

[4.1 执行顺序](release-4.1.md)统一阶段入口和回读证据。以下说明按当前阶段查阅。

先读[2.4 器件与工艺复核](release-2.4.md)。模型选型、模块试排和分支试算各有独立步骤。

DSH V4.1 Flash 每次处理一组器件或一个网。先看 counts、viaCounts、examples 和 missing，按需要读取报告中对应的 quality 条目。现场命令只读。用新文件名保存每次采集和复核结果。

## 两个离线样例

在仓库根目录运行，需要 Node.js 20 和 Python 3.10 或更新版本，仅用标准库。Python 命令默认是 python，也可以把 CLI_EDA_PYTHON 设为本机解释器路径。下列样例由脚本构造，参数没有生产含义。

```powershell
node examples/pcb-assembly.mjs clean.json
node tools/pcb-quality.mjs clean.json --stack examples/pcb-quality-stack.json --out clean-report.json
node examples/pcb-assembly.mjs fault.json --faults
node tools/pcb-quality.mjs fault.json --stack examples/pcb-quality-stack.json --out fault-report.json
```

第一组应为 OK，第二组应为 BLOCKED，退出码 1。第二组包含实体相交、丝印压开窗、印字碰外框及孔心落在焊盘内。缺测退出码 2。阻断和缺测同时出现时先报阻断，同时列出缺测项。

## 在当前工程执行

1. 先按 [CLI 约定](cli.md)核对会话、工程和活动 PCB。按[叠层说明](pcb-tools.md#先确定层数与布线范围)建立本地决策，补充本页的 quality。先查器件禁布、接口、散热、回流和板厂要求。
2. 布局完成、展示前取本次快照。模型、封装源、阻焊、钢网和钻孔数据均为本地私有资料。采集期间不要操作画板。

```powershell
node tools/pcb-snapshot.mjs 布局.json --assembly --stack 层数决策.json
node tools/pcb-quality.mjs 布局.json --stack 层数决策.json --partial --state 项目.route-state.json --out 布局诊断.json
```

3. 多层或球阵板先完成[分层与试算](pcb-routing-plan.md)，未启用分层的普通双层板省略 --state。局部验收允许尚未布通或填充，必须先通过[铜区规划与占用检查](pcb-copper.md)。按位号解决干涉、关键脚距离、走线通道问题，重新取证。丝印待办在交付前修复。确认本轮授权范围后登记布局和网络队列。confirm 和 done 分别使用本阶段最新的装配快照，两者的 --stack 决策内容必须相同。队列命令见[恢复与验收](pcb-tools.md#恢复与验收)。
4. 正式布线时按[布线专项](../.dsh/skills/pcb-routing/SKILL.md)逐网验证。局部 A* 输入的 viaKeepouts 是 mil 矩形列表，按 [示例](../examples/pcb-route.json)写入路径区域全部焊盘、开窗及禁孔区，含同网起终点。先同层，再尝试移动支路或旋转器件。需要换层时先短引出焊盘。核对候选与实际开窗，预览不能证明障碍输入齐全。
5. 重算覆铜、保存重开后再跑整板检查。现场门禁直接采集装配证据，避免依赖上一版快照。

```powershell
node tools/pcb-gate.mjs --partial --stack 层数决策.json --state 项目.route-state.json --out 局部门禁.json
node tools/pcb-gate.mjs --stack 层数决策.json --state 项目.route-state.json --out 完整门禁.json
node tools/eda-selfcheck.mjs --stack 层数决策.json
```

局部和完整现场门禁均保留 2.2 的层数与回流检查。离线 OK 仅证明所给快照的已实现项目通过。打样前仍须完成[独立审查](../.dsh/skills/check-pcb/SKILL.md)。

## 怎样读报告

| 报告字段或代码 | 操作 |
|---|---|
| BYPASS_GAP、REVIEW_BYPASS | 按 deviceChecks 核对手册及两端铜边。手册已有上限时禁止改为仅测量。 |
| LOCAL_VIA_BUDGET | 已匹配器件的关键局部网发生换层且无依据。优先尝试旋转或同层扇出。 |
| VIA_APPROVAL_PENDING | 待独立确认的例外。检查钢网、工艺、复核人及外部批准摘要。 |
| BODY_CLASH | 模型三角面穿插。按 refs 和 pointMm 定位，先释放装配空间。外接框重叠量不能直接用作移动量。 |
| BODY_GAP、REVIEW_GAP | 计算实际表面间隙。碰触或小于项目要求时阻断。0.65 mm 为邻近对筛选范围，单纯接近只提示。 |
| SILK_OPENING、SILK_COLLISION | 按实际丝印笔画和轮廓核对开窗、外框和位号，包括位号压到自身封装外框。先移动位号、整理局部，切勿隐藏必要标识。 |
| VIA_INSIDE、VIA_CUT、VIA_MASK | 分别代表孔心在盘内、孔边切盘、孔边侵入开窗。按 via 和 pad 定位。默认阻断。 |
| VIA_PASTE | 钻孔侵入独立锡膏开口，即使周围没有焊盘也会阻断。已命中焊盘或阻焊开窗时，在原记录标注 paste，避免重复计数。viaCounts.paste 为接触锡膏的普通孔数，封装孔另查 assembly.pasteVias。 |
| VIA_RING_ONLY | 只有铜环接触同网焊盘，复核制造余量。异网或与通孔焊盘冲突直接阻断。 |
| VIA_BUDGET、LENGTH_BUDGET | 超出项目逐网过孔或总长预算。直线总长计入所有分支。含圆弧时不报总长达标。 |
| REVIEW_VIAS、REVIEW_DETOUR | 至少四个孔，或两端同面却用了两个及以上孔，或两脚网直线总长超过脚距 1.6 倍。仅用于筛选，复核回流、扇出、过孔阵列和必要绕行。 |
| MODULE_SPAN、MODULE_ROTATION、PIN_SPAN | 模块焊盘范围、允许角度、关键同网脚距超限。按项目调整朝向和位置。 |
| reviewCompactness、longestLinks | 前者为 true 时，关键脚距或模块仍需人工复核。后者列出各模块所选脚对中距离最远的一对，摘要最多展示六个模块。 |
| bands、modules、nets | 模型投影之间贯穿全板的空白带、模块几何、各网逐层直线长度。留空可能用于禁布或隔离，不据此直接缩板。 |

## 项目参数和工艺例外

从[质量参数示例](../examples/pcb-quality-stack.json)复制 quality 至本项目的层数决策。距离以 mm 计，角度以度计。模块范围按旋转后的焊盘外接矩形合并，links 按焊盘中心距检查。复杂回路应另外复核实际电流路径。对关键 IC、反馈、输入旁路、采样与接口优先写入模块、相关脚对、网络预算和来源。无项目依据时只列出实测和待核项。NO_MODULES 表示模块紧凑度未定量验收。

没有可引用的距离上限时，在模块的 links 中写入 `{"from":"T1.1","to":"T2.1","measureOnly":true}` 并在 evidence 记录选取这对脚的依据。此时只测距离，报告 REVIEW_PIN_SPAN。保留已有的项目限值，禁止把 maxMm 改为仅测量以消除超限。未给出上限也未注明仅测量的脚对会报缺测。

封装自带孔须核对复合 ID、封装源内 VIA、坐标、孔径和外径。此类孔在局部检查提醒，完整检查在工艺记录缺失时返回缺测。后加的地孔默认按普通孔检查。对确需盘中孔并得到工艺确认的设计，在 quality.viaExceptions 逐项写入以下字段，用本次复核的原始 mil 值。记录不能豁免异网、通孔焊盘冲突、实体相交或丝印问题。

```json
{
  "projectId":"当前工程 ID", "documentId":"当前文档 ID",
  "viaId":"过孔 ID", "padId":"焊盘完整 ID", "net":"实际网络",
  "xMil":100, "yMil":100, "holeMil":12, "diameterMil":24,
  "reviewer":"独立复核人", "stencil":"已核实的实际钢网方案",
  "approved":true, "process":"已确认的具体工艺", "evidence":"工艺确认记录及来源"
}
```

检查器校验记录与回读是否匹配。是否获得批准、实际选用的塞孔盖镀、钢网和焊接工艺由审查人核实。 项目字段本身不构成批准，完整步骤见[独立确认](release-2.4.md)。

## 支持范围

支持已验证的专业版 Parts OBJ、毫米制 4.5 Gerber 和钻孔导出格式，当前以顶面贴装、工程库封装和常用矩形、圆形、长圆焊盘为主。逐孔核对钻孔表中的坐标与刀具直径。模型按导出顺序与器件原点匹配，中心误差上限 0.10 mm，仅接受唯一分组。模型缺失、底面器件、无法配准或不支持的格式需补查，不能以 DRC 为零替代。曲线丝印分段近似，模型检测未包含实物公差、插拔和贴片设备空间。单份导出包限制为 22 MB。快照内容摘要用于发现误用和改动，不证明数据来源可信。不要上传带有工程数据的 JSON 或导出包。

## 测试板暂记

`pcb-quality --partial` 对丝印记录 pending，终检仍按 issues 复核。真实干涉、阻焊缺测、未知错误和 Python 启动失败不能按模型配准处理。单个大文件在编辑器内一次导出，按最多 3,000,000 字节分块回传，仍受 22 MB 总上限约束。

仅在用户明确同意本次测试板暂记模型配准缺测时，将上次检查实际返回的 requests 对象逐项复制至同一决策 JSON 顶层的 routePermits 数组，每项追加 source（授权出处）和 userInstruction（用户明确授权的原话）。项目中的任意 approved 标记无效。仅适用于 MODEL_ALIGNMENT，目标、文档、会话、摆位、模型或规则变化后需重新核实。撤销时移除该条或设置 revoked 为 true。记录用于追溯用户授权，不能认证外部身份，不得自行填写用户未给出的许可。

保留原账本，按变更后的决策补验受影响组。允许暂记的配准缺测会出现在 pending，写入后仍显示。它不证明三维干涉已清零。终检不接受暂记。
