# 模块内连线与器件一致性 · 2.7

[2.7 执行顺序](release-2.7.md)统一阶段入口和回读证据。以下说明按当前阶段查阅。

## 离线走通一条信号链

在仓库根目录运行以下命令，输出文件名需要尚未使用。示例是自编几何数据，只演示排版与连线。

```powershell
node tools/sch-layout.mjs plan examples/sch-signal.json --intent examples/sch-signal-intent.json --out _artifacts/signal.json --svg _artifacts/signal.svg
node tools/sch-layout.mjs check _artifacts/signal.json --intent examples/sch-signal-intent.json
```

打开预览，沿 J1 → U1 → R1 → J2 查看输入、放大、滤波及输出。R2 位于 U1 下方，连接反馈脚和放大器输出。C1 接滤波节点。四个信号分别形成一个导线组。图中矩形代表本体、文字和所需空间，绿色线是信号试走结果。电源和地、真实符号、引脚文字及最终网名位置须在现场验证。

## 布局输入

沿用[分区版式](schematic-layout.md)。参考 [输入样例](../examples/sch-signal.json)和[逐脚意图](../examples/sch-signal-intent.json)。使用现场数据时先按[CLI 约定](cli.md)确认目标。原理图坐标单位为 10 mil。

| 字段 | 用法 |
|---|---|
| 顶层 signalNets | 把需要画成连续路径的供电网列为信号，例如 `["VIN","5V"]`。默认仅对精确的常见电源、地名称放宽，SW、FB、VREF、BIAS 和 BUCK_VIN 均按信号处理 |
| 块内 mainPath | 从左到右的位号数组。相邻位号需共享信号。一个区有至少两条多脚信号时须给主链。多条独立电路没有共同主链时以 pathReason 写明原因，每条信号仍须连通 |
| 块内 requiredNets | 填本区必须连通的反馈、增益和滤波等关键网络名。每条至少有两个本区引脚，网名误拼形成单脚短桩时拦截。其他单脚信号列入 warnings，逐条核对跨页或外部端口 |
| 器件 pinNumbers、pinSides | 和 pins 同序的真实脚号、出线方向。capture 的草稿会带出。现场以实测端点为准，离线缺方向时按本体外廓估算 |
| 器件 near、side、maxDistance | 本区锚点位号和方位 left、right、top、bottom。可指定原点曼哈顿距离上限。锚点须为非从属件，主链成员不再指定 near |
| layout、from | 来源模块版式名和来源器件键。先按角色、引脚和方向匹配，主链、锚点与锁定约束优先 |

试排会对齐主链相邻信号脚，并为外围件寻找邻近合法网格。给定意图后，各候选都试走同区信号。先选违规少的结果，再比较原有成本加 signalCost。signalCost 累加线长、每次折弯 20 和每次独立导线内部交叉 80。结果的 modules 提供下列复核数据。

- coverage 为器件本体整体外接矩形占正文区面积的百分比。density 为各本体面积之和占该外接矩形的百分比。至少四件且 coverage 低于 15% 或 density 低于 3% 时提示人工检查。留白提示不会单独否决方案。
- similarity 为已映射位号的相对摆放相似度。位置先去中心、按整体欧氏长度归一，再以两组向量距离的一半从 1 中扣除并换算为百分制。相同排列平移和等比缩放得分相同。映射少于两件或坐标退化时不打分。原始结果保存在 scores。这个数不验证电路功能。

## G14 模块连线

- 同区同信号有两个以上引脚时，要求全部到达同一物理连通分量。检查导线组 ID、折点和引脚端点，分支要在交点拆段。线段相交、独立线组接触、同一个 ID 下的离散折线和同名标签都不能代替实线。多脚分支以同一次 Source add 写入，禁止回描支路。
- 同区同一信号至多一个可见网名。跨分区的同名接口每区命名一次，本区多脚仍需连在一起。单脚信号需复核跨页端口及预留意图。以导出网表逐脚比对最终网络名，注意客户端可能把名字转成大写。
- 单页工程执行 `node tools/route-nets.mjs 引脚意图.json --layout 方案.json` 只读试走。先主链，后支路与电源。避开本体、可见器件标注、无关引脚和分区边界。路由器尝试直线、直角、错位折线及树形分支，搜索失败会列出网络和位号。调整局部位置或方向，重新采集与规划。多页工程分区处理并核对跨页端口和全工程网表。
- 核对授权与预览后才加 `--apply`。单页工程已有线页只允许用 `--replace-id` 原位改唯一的命名信号组，`--wipe --apply` 已阻断。局部修改按[局部修复](../.dsh/skills/schematic-repair/SKILL.md)处理。电源和地允许旗标，`--per-pin` 仅接受纯电源和地的意图，`--chain` 不能绕过信号检查。
- 现有主链或支路位置不符时按最新回读核对方向、距离与位号。先定位断开的网络，若原位置可连就只改该线组。不要为排版改动逐脚意图。

## 选型快照

从实际库搜索、手册和已核对的样本逐位号冻结下列字段，写入项目本地的选型 JSON。示例使用说明文字，不能拿来选料。选型快照独立于待检查的页面，不能从待验页面直接复制一份作为依据。

```json
{
  "R1": {
    "libraryUuid": "实际所属库 UUID",
    "uuid": "实际器件 UUID",
    "footprintUuid": "实际封装 UUID",
    "supplierId": "实际供应商编号",
    "manufacturerId": "完整厂家型号",
    "properties": {"Resistance": "10kΩ", "Tolerance": "1%"}
  }
}
```

可一并冻结 supplier 和 name。properties 的键取自样本 OtherProperty，按原值去首尾空白后比较，避免因换算、单位或大小写掩盖差异。R、C、L 须冻结 Value、Resistance、Capacitance、Inductance 或对应中文实值字段。非标准属性键用 valueKey 指向 properties 中的实值。现场有可识别的数值时，须按原键逐项冻结。实值仅见于库名称时填写含数值和单位的真实 name。只给公差或通用名称会判缺测。阻容感的电气参数、封装和型号要逐项复核。非采购或自制件可用 `"supplierId": null` 并给出 reason，仍需库身份和封装，另列采购范围待审。不可用这个入口解除现有料号冲突。

## G15 器件标准化与交付检查

按真实项目替换文件名。第一条命令在验证首样后按每批最多五件重复使用新文件名。partial 只免除冻结清单中尚未放置的器件，已落图器件必须完整核对。全页完成后取消 partial。保存、等待屏障并重新打开目标页，再执行最后三条命令。

```powershell
node tools/sch-layout.mjs capture --out 首样.json --draft 草稿.json
node tools/sch-layout.mjs parts 首样.json --parts 选型.json --partial
node tools/sch-layout.mjs capture --out 重开.json
node tools/sch-layout.mjs check 重开.json --layout 方案.json --intent 引脚意图.json --parts 选型.json --out 诊断.json
node tools/sch-gate.mjs --layout 方案.json --intent 引脚意图.json --parts 选型.json --pages 1
```

警告条数按组计，展开 affected 并按位号核查。供应商编号不匹配时，先对照设计规格、冻结料号、落图属性及供应商目录。若设计值变了，按新规格重新选料并更新有依据的决策。若只是录入错误，恢复已确认规格。应用器件标准化前先看差异，重验引脚、封装、网表和 BOM。不可清空编号或关闭规则消除警告。

嘉立创可能将 ATTRMATCHCODE 标为 warn。现场门禁保留原始类型并阻断交付。缺意图或选型快照时不能报自动通过。完整出图仍需执行 lint、自检、重新导出 SVG 和[独立审图](../.dsh/skills/check-schematic/SKILL.md)。

## 同版导出与线组检查

落图和保存重开后各取新文件，核对会话、工程、页和版本。先按目标方案检查分区，再运行现场门禁。检查过程中不要改图。

```powershell
node tools/sch-layout.mjs capture --out 现场.json
node tools/sch-export.mjs 现场.svg
node tools/sch-layout.mjs check 现场.json --layout 方案.json --intent 引脚意图.json --parts 选型.json --svg 现场.svg --out 复核.json
node tools/sch-gate.mjs --layout 方案.json --intent 引脚意图.json --parts 选型.json --pages 1
```

- 有导线的页面运行 `sch-gate` 时自动读取当前 SVG，无法取证时禁止自动通过。另留同版导出文件供重放和目视复核。`svg.ok` 对照每组的端点和重复次数，允许端点顺序相反。客户端回读的独立四元组不能首尾拼成新线。导出格式不同或组号、线段不一致时先解决缺测。SVG 比对仅覆盖导线，仍需看真实文字、符号和整页构图。
- `wireDrawing.overprints` 按文字内框估算网名压自身线的风险。先核对局部 SVG，再移动网名属性。suggestedAnchor 单位 10 mil，空值表示需要另找空间。候选不改工程，复检前不能当成修复完成。
- `retraced` 的 duplicates 统计同组同端点的重复段，含反向线。partial 列出局部共线重叠区间。重新按节点拆出主干和支路，保留分支连接和逐脚意图。两类问题均阻断自动通过。
- `detours` 对去重后总长超过包围框宽高和 1.8 倍且超出至少 80 单位的线组提示复核。多支路可以有合理长度。`pinContacts` 提示人工核对引脚文字与导线，勿直接删线。把处理依据写入 STATUS。
