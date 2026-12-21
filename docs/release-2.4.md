# CLI EDA 2.4.0 · PCB 布局和局部布线

> 历史版本和字段示例。实际操作使用 [2.7 当前步骤](release-2.7.md)，不要按旧示例清页、直接写线或省略现场证据。

适用 DSH V4.1 Flash。沿用 [2.3](release-2.3.md) 的装配检查、层数一致性和默认禁止整板自动布线。新版本将器件布局检查接入布局确认、逐网进度、离线审计和现场门禁。仅在当前分支离线试算，不向编辑器批量发送布线。

## DSH 操作顺序

1. 合并询问缺少的关键需求，非阻塞事项只问一轮。等待期间可核对资料和离线试排。关键授权、安全要求和未定工艺继续待核。
2. 先执行 `node tools/pcb-preflight.mjs`。用合成件检查 Node 到 Python 的实际装配调用。将 `--parts 选型.json` 加到同一命令，按库和封装分组，摘要列前 12 组。对照模型原点、引脚出口、极性、钢网和丝印。已有同版装配快照时加 `--snapshot 试排.json` 核对型号和实际模型配准。缺模型、导出失败或 Python 调用受限先修复环境。READY 仅代表已执行的预检项目。
3. 固定连接器与机械约束。用 `node tools/pcb-plan.mjs place examples/pcb-place.json` 熟悉试排。换成当前模块输入，先比较 bestByAngle 的朝向、关键回路与回流通道。links 可用正数 maxMil 和 evidence 约束焊盘中心距。该上限与手册的铜边净距不同。先选主芯片朝向，再放外围。
4. 按[装配说明](pcb-quality.md)回读并执行 `pcb-quality.mjs --partial --stack`，先解决 BYPASS_GAP、干涉、开窗和关键换层。展示后等待用户确认布局。confirm 和 done 要求相同决策摘要。2.4 的布局签名新增厂商型号、焊盘编号和金属化状态。旧版队列或换料、改脚后显示 stale 时，复核差异及用户原确认范围后重新登记队列。
5. 一次处理一个网络的一个分支。新候选先检查端点，再做局部 A*。同因连续失败三次或耗尽预算，记录障碍并改变起点、通道、朝向或局部布局。布局有变化时按影响范围重新确认。不能靠重开进程继续原样搜索。
6. 同版快照只采一次，局部查询使用 pcb-focus。按位号、网名、失败类别和下一步回报，完整证据写入本地 --out 文件。每次实际改板仍按[执行约定](../.dsh/skills/eda-execution/SKILL.md)单件验证、每批最多五件、回读。重算、保存重开后再跑完整门禁。任何阶段不可把删预算、重写快照或克隆宽松门禁当成修复。

## 器件规则

规则文件为 [pcb-device-rules.json](../lib/pcb-device-rules.json)。依据 ManufacturerId 精确匹配所列型号，按实际引脚和网名查连接。deviceChecks 列出命中器件、手册、引脚和测量。未命中的器件需独立核实手册，不能据此宣称通过全部器件要求。

- [TI TPS5430-Q1 引脚表与 7.4.1](https://www.ti.com/lit/ds/symlink/tps5430-q1.pdf)要求输入旁路靠近 VIN 和 GND 两脚，分别在 1 mm 内。按连接 7、6 脚两网的同一只电容，核对两端铜边最小间距。支持正交矩形、圆形与长圆，不能测的几何保留缺测。结合资料复核至少 4.7 µF 的低 ESR 陶瓷旁路、介质与有效容量。工具检查记录中的标称容量及 X5R 或 X7R，电压降额和 ESR 仍需人工核对。脚距即使设成 measureOnly，或删掉整个模块，也不关闭此检查。
- [TI INA333 第 10.1 节](https://www.ti.com/lit/ds/symlink/ina333.pdf)强调缩短走线并就近布置旁路。报告给出旁路位置供复核，未对该系列套用 1 mm。分离供电或特殊拓扑需按实物连接复核。
- LOCAL_VIA_BUDGET 是项目布线策略。上述降压器的 BOOT、PH、VSENSE 和仪放的 RG 两端默认同层。确需换层，在布局确认前给对应的实际网名记录 maxVias 和可复核的 evidence。显式上限仍由 VIA_BUDGET 检查。其余网络仅按项目要求核预算。出现 REVIEW_DETOUR 时读取 detours 中的真实网名。

在原有 --stack 文件的 quality 中补充以下字段。示意型号、位号与依据必须换成项目实值。电容记录按位号与 PCB 厂家型号对照。不同网的两个电容不能拼成一个合格旁路。

```json
{
  "capacitors": {
    "C8": {"mpn":"SAMPLE-CAP","uF":10,"dielectric":"X7R","evidence":"器件手册及选型快照位置"}
  },
  "nets": {
    "SAMPLE_NET": {"maxVias":0,"evidence":"当前项目同层试排依据"}
  }
}
```

## 同一分支的候选试算

```powershell
node tools/pcb-plan.mjs batch examples/pcb-batch.json
node tools/pcb-plan.mjs batch 地线分支.json --snapshot 铺铜回读.json
```

[合成输入](../examples/pcb-batch.json)沿用 route 的 mil、bounds、obstacles、viaKeepouts、宽度和净距。用 1 至 64 个 ends 替换单个 end。所有落点都应能连接同一目标连通区，不能把不同网络或多个必连分支混入。工具不从几何输入推断网络授权。先筛重复、越界和被障碍覆盖的端点。原层优先，双层有换层预算时最多先用约三分之一搜索状态评估原层。maxStates 在本次共享，默认 50000，最高 200000。maxVias 可限制单条候选的新增孔，按网络剩余预算填写。只返回最多三个已找到的候选，按过孔、长度和点数比较。不能据此断言全局最优或实际布通。

route 与 batch 都执行非负整数 maxVias。batch 结果中的 untried 表示尚未试算的合法落点数。已有实际覆铜时可在分支文件增加 plane 对象，并同时提供 --snapshot。layer 为目标参考层，anchor 是人工核实属于主地的同网现有通孔或过孔中心，单位 mil。projectId 和 documentId 必须与快照一致。ends 是本分支落点及走线层，筛选时以现有通孔贯通到参考层。

```json
{"plane":{"layer":2,"anchor":[40,100],"projectId":"demo","documentId":"demo-page"}}
```

按实测专业版 PourFills 的 10 mil 路径坐标换算，筛选同一实心外轮廓并排除内孔、边界附近点和其他填充。支持直线及不超过半圆的分段圆弧，弧线离散近似。热焊盘、跨填充桥接、复杂嵌套和新孔可能需要另查。没有可靠锚点时停下复核，不能把几何筛选当作连通性证明。回读实际连接、重算与 DRC 仍需执行。

## 工艺复核

旧版单独填写 approved 为 true 不再足以放行。普通压孔默认阻断。封装自带孔在局部阶段提示，完整门禁缺少确认时为 INCOMPLETE。已有其他阻断项时同时展示缺测。工艺确需例外时按[逐孔字段](pcb-quality.md)记录 process、evidence、reviewer 和 stencil，后两项分别为独立复核人和实际钢网处置。核实有无锡膏交叠。reviewer 与工艺证据不能由代理虚构。

1. 用完整的离线质量命令输出本机报告。在 quality.warnings 中找到 VIA_APPROVAL_PENDING，对照实物与板厂记录逐孔检查 approval.ready 与 approval.digest。待核、未定钢网和无依据的记录不可批准。
2. 复核人确认工艺后，由操作人通过启动环境提供 CLI_EDA_VIA_APPROVALS，值为已确认的逐孔摘要，用英文逗号分隔。禁止代理设置该变量、自动复制待核列表或把批准值写入项目和发布包。
3. 原环境复跑完整门禁。摘要绑定工程、文档、孔、盘、网络、几何、锡膏相交与记录内容。孔或处理方式变化后须重核。摘要只用于防止同一决策文件自行放行，身份验证、主机环境和记录真实性由复核人控制，实际生产批准仍查板厂文件。

## 验证

运行 npm test、npm run test:python 和 npm run pack:github。公开包仅含合成样例、技能、文档及工具。保留根目录 .dsh。评估下一轮效率时分别记录模型、工具、问答等待、局部试算次数、搜索状态和失败分类。以实际整板复跑评估时间，不能把单分支基准直接换算成整板节省。
