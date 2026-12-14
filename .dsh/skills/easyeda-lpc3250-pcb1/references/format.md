# 不依赖参考板的生成方式

## 1　输入契约

精确画出同一块板需要固定设计的几何自由度。例如仅给 D6 的三只引脚、线宽、过孔和目标长度，仍能得到很多条等长路线。这里把每个转折、过孔孔心、换层、铜区和引用明确保存。执行只需本技能的文件。没有内嵌成品工程、整份 PCB 文档、参考图片、原工程路径、远程下载或随机布线器。不可声称仅靠通用规则就能推导出同样的 6426 段走线。

生成核心见 [pcb1.py](../scripts/pcb1.py)。运行时用文件位置解析资源目录，不扫描用户的桌面。assets.sha256 供校验随包资源，baseline.json 记录从定版数据独立得到的类型摘要和文档摘要。生成阶段对照原始摘要，然后再从输出文件重新解析。不要从一个新生成的错误文件反向覆盖基准。

| 资源 | 记录的量 | 用途 |
|---|---|---|
| [circuit.json](../assets/circuit.json) | 142 份非 PCB 文档，含 81 个 DEVICE、27 个 FOOTPRINT、25 个 SYMBOL、6 个 SCH_PAGE 以及 BOARD、SCH、CONFIG | 原理图、符号、封装和关联。运行时拒绝含 PCB 的此类输入。实际装板引用 13 种封装 |
| [container.json](../assets/container.json) | 版本、工程清单、板页归属和导出位置 | 保持 CPU、PCB1 和六张原理图的归属 |
| [placement.csv](../assets/placement.csv)、[links.json](../assets/links.json) | 器件坐标、层号、角度、原生 ID、库关联、pinSwapInfo | 以位号关联跨表，保留脚名与装配方向 |
| [labels.csv](../assets/labels.csv) | 183 条属性的偏移、层、字号、角度和父子关系 | 维持 Footprint、Designator、Device 三个属性 |
| [pins.csv](../assets/pins.csv) | 693 个焊盘的网络、本地 ID、绝对中心、角度和几何 | 写入 PAD_NET。复核时从工程包的封装局部坐标重新变换 |
| [segments.csv](../assets/segments.csv)、[holes.csv](../assets/holes.csv) | 网络、真实层号、线宽、两端、孔心、孔径、ID 和次序 | 生成 LINE 与 VIA。表名 holes 表示导通过孔，机械孔另表 |
| [teardrops.csv](../assets/teardrops.csv) | 弧形路径与 refs | 恢复依附关系和圆弧，不用当前编辑器默认参数重算 |
| [mechanical.json](../assets/mechanical.json) | 板框、安装孔、标注和板外文字 | 开始操作时锁定机械基准 |
| [stack.json](../assets/stack.json)、[options.json](../assets/options.json) | 层、物理叠层、画布、对象显示、工艺选项 | 保持文件视图及层类型。重开验证另查原生层管理器 |
| [constraints.json](../assets/constraints.json)、[pairs.csv](../assets/pairs.csv) | NET、RULE、RULE_TEMPLATE、RULE_SELECTOR、六组端点和原生读数 | 通过实际成员与矩阵核规则，不能仅看规则名 |
| [copper.json](../assets/copper.json)、[contours.json](../assets/contours.json) | 禁铺区、局部铜、铺铜定义和活动页缓存 | 定义用于编辑，缓存用于恢复定版时的真实轮廓 |
| [export-order.json](../assets/export-order.json)、[export-fields.json](../assets/export-fields.json) | 工程封装次序、序号、库占位、作废标记、归档特有规则和缓存 | 适配 4.1.126 工程归档与活动画布的表达差别 |
| [layer-manager.json](../assets/layer-manager.json)、[native-rules.json](../assets/native-rules.json) | 层管理器参数和原生 API 配置 | 复核配置时读取。没有把历史 DRC 布尔值当成本次运行返回值 |
| [baseline.json](../assets/baseline.json) | 定版活动源、归档、每类图元、六个原理图页和库文档的 SHA-256 | 校验有无几何、网络、元件库或归档差异 |

## 2　数据如何组成活动页

1. 先建以 sequence 索引的槽位。0 为 DOCHEAD，1…9014 为图元。每个序号必须唯一且连续。顺序只决定序列化，布线拓扑按网络重新建图。
2. 非表格对象按类型存成 [sequence, id, 字段]。先恢复板框、物理层、网络、规则与铜形。各表数字由 JSON 数字语法还原，保留整数、小数与浮点数据。CSV 为 UTF-8 BOM，脚号、器件 ID、空网按字符串处理。勿通过电子表格自动转换为日期或科学计数再保存。
3. 组件用位号关联到原生组件 ID。三类 ATTR 的 parentId 指向此 ID。PAD_NET 的复合 ID 是类型、组件 ID、脚名、本地焊盘 ID 的 JSON 数组字符串。空网保留空字符串。没有将 693 个焊盘替换成游离铜焊盘。
4. 每条 LINE 使用 partitionId 为空、groupId 为零、locked 为 false、zIndex 为 −1。所有真实宽度逐条读取。VIA 以 NORMAL 建立，保留顶底阻焊扩展和空的 unusedInnerLayers。TEARDROP 从表中读 path 和 refs。不要因顺序中存在相同路径或相同引用而自行去重。
5. EQLEN_GRP 按同一 sequence 和 group_id 合并各行，保留 name、sort 和 pads。native_mil 用于测量比较，不写回成伪造长度属性。
6. 每行以 JSON 头、两个竖线和 JSON 主体组成，换行前有一个竖线，活动板源用 CRLF，最后一条不带结尾竖线。完整文件的预期 SHA-256 为 `aad688928f953ec3ce3a86de3f59539d595e0b923c2ffe22f21ae8d05ac82c0b`。改换行或格式化 JSON 也会影响这个值。

## 3　怎样组成可编辑工程

先按有效图元生成板页，再按 export-order 中的序号、ticket、firstTicket 映射工程记录。正序号复用刚建出的组件、线、孔等。负序号仅引用归档辅助对象。归档保留 696 个删除标记，含 693 个过时 PAD_NET、两条作废 RULE 和一个已撤销的临时测量组。没有主体的记录不能算成有效图元。临时 CHECK_FULL_17 不能出现在最终六组里。

工程版对编辑器状态和部分字段使用独立表示。活动页有 21 条 RULE 和 135 条 RULE_SELECTOR，归档是 30 和 134，不能把两类文件逐行硬比。归档应与归档基准比，活动页应与活动页基准比。工程内有 9089 条非空 PCB 记录。其余文档通过 [电路数据](../assets/circuit.json) 组装，PCB 页插入指定序位。去除易泄露身份的 DOCHEAD.user，保留电路数据和库关系。ZIP 中生成 project2.json 和一份 epru，忽略历史封面图。默认验收比较内容，ZIP 压缩字节可随运行库变动。

## 4　铜形与可视化

POUR、FILL、REGION 的输入路径在原生 mil 坐标系。活动页 POURED 的缓存坐标换算到 mil 要乘 10，弧角按度读取。LAYER_FILL 的坐标原样使用，弧角要除以 10。圆弧从当前位置到给定终点，半径为弦长除以两倍半角正弦绝对值。先判断旋转方向、是否大弧，再根据显示坐标轴方向绘制。多轮廓用外边界和孔洞组合。只对图谱做显示变换，生成工程时不重采样、不改原始数组。

若需要自己扩展图谱，只改 [atlas.py](../scripts/atlas.py) 和 [atlas.html](../scripts/atlas.html) 的渲染。它使用实际焊盘中心、线宽和过孔坐标。界面中重叠的铜层颜色、位号标签和圆圈属于讲解标记，不能用于制板输出。

## 5　修改边界

本技能的目标是固定版本。手工把局部坐标改动后，原始摘要会失败，这是正确行为。若明确要求变体，复制到独立设计工作区，使用重建的工程做起点，独立保存新版本、差异表、DRC 和补测结果。保留原技能与定版摘要。不要以更新摘要、删除等长组、关闭 DRC 或忽略缓存的方式让改版通过原版验收。
