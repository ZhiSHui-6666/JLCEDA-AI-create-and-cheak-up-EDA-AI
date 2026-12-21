# 原理图版式工具 · 2.7

[2.7 执行顺序](release-2.7.md)统一阶段入口和回读证据。以下说明按当前阶段查阅。

首次试排建议同时传 `--intent`。主链对齐、支路、网标、试走及选型记录见[模块内连线与器件一致性](schematic-flow.md)。

面向 DSH V4.1 Flash 的执行顺序是查一个模块、核对位号、试排、检查、按问题局部修复。先看命令摘要，大文件保存在项目的 _artifacts 下。所有 JSON 与 SVG 输出只创建新文件。只有 capture 读取编辑器，本工具的所有命令都不写入 EDA。

## 离线演练

没有本机资料也可用[公开演示](../examples/sch-quickstart.json)。`--demo` 只选择合成的位号和几何。演示模式不提供生产参数。

```powershell
node tools/sch-layout.mjs search 信号指示 --demo
node tools/sch-layout.mjs focus '信号指示模块' D1 --demo
node tools/sch-layout.mjs plan examples/sch-quickstart.json --demo --out _artifacts/led.json --svg _artifacts/led.svg
node tools/sch-layout.mjs check _artifacts/led.json
```

有对应资料时在根目录运行以下命令。示例采用降压模块的位置关系，元件尺寸为演示数据，电路不完整。需要先建库。

```powershell
python -X utf8 tools/learn.py
node tools/sch-layout.mjs search TPS54302 --limit 2
node tools/sch-layout.mjs focus 'DC-DC 降压模块' U6 --limit 4
node tools/sch-layout.mjs plan examples/sch-layout.json --out _artifacts/demo/plan.json --svg _artifacts/demo/plan.svg
node tools/sch-layout.mjs check _artifacts/demo/plan.json
node tools/sch-layout.mjs score _artifacts/demo/plan.json --limit 3
```

search 按模块、页内主器件或所属功能模块检索。同模块相同版式合并显示。focus 省略位号时返回核心键，指定键后返回最近的元件偏移、标注位置、旗标与导线段。多单元器件的 #序号只用于同页查找。举例中的 U6 只作为来源锚点。按来源与目标的真实符号、引脚功能和方向逐个匹配。

## 输入约定

按[示例](../examples/sch-layout.json)建立项目文件。坐标向右、向上为正，单位为 10 mil。所有框按左、下、右、上填写。除器件局部几何外都用图纸绝对坐标。

| 字段 | 含义 |
|---|---|
| unit、area | 填 10mil 和图纸外框或目标区域，工具再向内预留边距 |
| keepouts | 标题栏、说明文字或已有区块的矩形禁区，按实际图幅调整。现场用 [plan --template](release-2.5.md) 合并实测标题栏。无模板且无禁区时的右下 30% 宽、25% 高估算只限离线预览 |
| grid、gap、title | 默认 5、10、35，分别用于原点吸附、包络净距及框内顶部留白，按项目调整 |
| blocks | 按阅读顺序给出 name 和 parts。可以全都给 box 固定分区，或全都省略让工具按列数试排 |
| layout、from | 可选。分区用唯一版式名或编号，器件用来源键。只借用相对位置，保留目标器件角度与镜像 |
| ref、angle、mirror | 目标页唯一位号键、已选朝向角度和可选镜像。尺寸必须对应此姿态。多单元保留现场 ID 和原位号对应关系 |
| body、pins、labels | 以目标器件原点为零点的本体框、引脚端点数组、可见标注列表。每项标注含 text 和局部 box，必要位号、实值、频率和型号须预留，冗余属性可省略。为引线和旗标补留空间 |
| at、locked | 图纸绝对原点。锁定时必填位置。已有页面先保留用户已定位置。plan 会重算未锁定器件，局部修改用 repair |
| role | 无 from 时可填 input、core、output、supply、feedback、aux，分别靠左、中、右、上、下、下方辅助区。特殊信号流优先用样本或固定位置 |
| links | 期望短接的位号对，用于几何排序。电气连接仍按独立的逐脚意图文件决定 |

## 分区约束

按同一个 JSON 给试排、布线与现场验收传递参数。对应项可以在 clearance 对象内覆盖，必须是正数。标题带占据每个框的顶部，以下内容间距从标题带下缘和其余三边计算。框线按中心线计算，粗线和特殊字体还要核对渲染效果。

| 字段 | 默认值 | 核对对象 |
|---|---:|---|
| page | 30 | 图纸四周到分区框 |
| frame | 20 | 相邻框最近边，共边不合格 |
| part | 20 | 元件本体及全部引脚端点到正文区边界 |
| label | 15 | 位号、参数、网名到正文区边界，分区标题到框顶和侧边 |
| wire | 10 | 每一段导线和旗标原点到正文区边界 |
| keepout | 20 | 分区框到标题栏及禁区 |

分区标题应等于块名，整段文字位于标题带内。多单元符号用现场 id 消歧。现场框与方案按四边坐标匹配，允许 0.01 单位的读回误差。角色不同但位置互换的器件也会报错。旧版本的可用区和标题预留可能需要重新测量。尚未落图的新稿无锁定项时，给 plan 加 `--reflow` 忽略旧框并重算。

## 试排、诊断和修复

工具枚举分区列数及 1、0.8、1.2 三种间距比例，保留物理尺寸。先放锁定件和核心件，按标注、引脚与本体的联合外廓寻找邻近网格。按冲突数、成本从低到高排序。成本按局部连线曼哈顿长度 + 25 × 非同行同列对数 + 各块内容包络面积之和 / 1000 + 3 × 原点偏移距离之和 + 500 × 间距比例偏离 1 的绝对值估算。传入逐脚意图后加上信号试走成本。系数仅供同一输入下比较。无可行解时输出问题和预览，禁止据此落图。搜索范围有限，失败可尝试重新分区、修正标注或扩大空间。

结果中的 plan 是可复用布局输入，scores 是历史候选，moves 是需核对的位置差异。图面变化后从最新实测值继续。局部修复只在现有框内移动白名单位号，保留其他位置和角度。冲突未减少就保留原方案。位号自身的叠字需要先修改标注位置。

```powershell
node tools/sch-layout.mjs repair 方案.json --snapshot 现场.json --only C1,R2 --intent 意图.json --parts 选型.json --out 修复.json --svg 修复.svg
node tools/sch-layout.mjs check 修复.json
```

## 现场回读

先按 [CLI 约定](cli.md) 检查会话和活动文档，在有元件的目标页执行。现场快照只保留在本地。草稿按单区生成，按项目重新填图幅留白、实际标题栏、分区、锁定件、角色和 links。旧页已有线网时，先标明受影响的线、旗标和跨区网络，移动后按新引脚重新规划。预览不产生电气连线。

```powershell
node tools/sch-layout.mjs capture --out 现场.json --draft 试排草稿.json
node tools/sch-layout.mjs check 现场.json --layout 方案.json --out 图面诊断.json
node tools/sch-layout.mjs repair 方案.json --snapshot 现场.json --only auto --intent 意图.json --parts 选型.json --out 修复建议.json --svg 修复建议.svg
```

现场修复以通过试排的原方案为基准。auto 从实测的器件冲突选取未锁定位号。仅授权局部更改时用明确位号。按 moves 复核前后位置，按 frames.restore 和 frames.unexpected 对照目标框及实测框。需改动的框、标题、导线和属性仍按现场身份处理，不自动清场。经授权应用后，用新快照重新执行 check，复查受影响的引脚和网表。冲突未减少时停止重复同一动作。未指定方案的现场检查会列出可测问题并返回缺测。保存并重开后用新回读结果做最后检查。

退出码 0 表示命令完成且受检项未报冲突，1 表示有问题，2 表示输入、采集或文件错误。捕获的可见属性缺测会保留诊断，需补测。文字按锚点、对齐、旋转、字号和字符宽度估算，缺少网名位置时标记 estimatedNetLabels。图上的装饰框与分区框可能需人工区分。最终仍需最新 SVG、逐脚网表、自动门禁及人工验收。
