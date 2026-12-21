# 铺铜决策与检查

[返回 4.1 流程](release-4.1.md#布局前规划) · [决策示例](../examples/pcb-copper-stack.json) · [合成快照](../examples/pcb-copper.json)

## 从现有案例开始

```powershell
node tools/pcb-copper.mjs cases PMIC --role power --limit 3
node tools/pcb-copper.mjs cases FPGA --layers 6 --limit 2
node tools/pcb-copper.mjs rules --role thermal
node tools/pcb-copper.mjs why NECK
node tools/pcb-copper.mjs check examples/pcb-copper.json --stack examples/pcb-copper-stack.json --stage placement
```

最后一条预期为 OK。示例只演示规划和布局检查，无制造文件，执行 final 不应通过。项目数值、坐标和依据须另外确定。

公开库的 29 个 PCB 模块中有 8 个保留铺铜定义，共 187 条。先用原始脚表和网名分类，再脱敏。19 条参考网络、146 条供电、6 条开关、1 条敏感网络、15 条用途待核。16 条有脚表匹配，其余已分类项仅有原网名提示。详见[证据分级](release-4.1.md#先判用途再脱敏)。按模块分散取样。每条可通过模块编号、定义序号及 SHA-256 对照原公开数据。用 `node tools/pcb-copper.mjs show 案例编号` 查看单条边界。spanMm 是简单轮廓的跨度，pins、vias 是整板同网数量。不能由此推出有效铜面积、载流能力、连接质量、良率或热性能。规则示例和[合成反例](../.dsh/knowledge/copper/counterexamples.json)与成品提取数据分开存放。

正式试排运行 `node tools/pcb-plan.mjs place 输入.json --snapshot 导入.json --stack 叠层.json`。在输入中填实际位号 ref。只有经回读确认的本区锚点器件可在试排时落入专用区，放置后逐焊盘复核。省略两个选项的旧命令只作通用几何预览。

## 决策字段

沿用一份叠层 JSON。保留原有 physicalSpec、层数、质量、线宽、时序和回流决策。坐标为 PCB 的 mil，长度限制按字段用 mm，面积为 mm²。plan 不臆造数值。板上没有相关用途时无需添加虚构铜区。

| 字段 | 何时填写 |
|---|---|
| returnPath | 双层省略时按顶底 GND 生成两条参考计划。多层显式给出目标层与网络。纯走线回流用 routed 和 evidence，确实没有铜区时写 copperPlan 空数组。 |
| copperPlan[] | 每个计划用途至少登记 net、layer、role、evidence 和 anchors。证据包含器件封装、文档版次、章节或项目计算。相同网络承担多种任务时分别登记。 |
| anchors | 实际同层焊盘、金属化通孔或已确认的贯通孔 ID。尚未打参考孔时可用 anchorIntent 描述未来落点。终检换成实际 ID，更新决策和同版检查。载流路径在布局确认时就需要可核的源与负载端。 |
| copperTraces[] | 不灌铜的供电、地、开关和敏感候选逐网填写 net、evidence。与该网铜区计划互斥。网名只是提醒，其他高电流或热焊盘由逐脚网表和手册补入。 |
| zoneMil | 非参考用途必须填 [左, 下, 右, 上]，均按坐标从小到大。参考面可省略。同层异网范围相交时两者写不同整数 priority，实际覆盖顺序按客户端核实。范围用于规划，不能作为实际面积。 |
| exclusiveMil | 可选的专用矩形，含所需避让空间。只划真正禁止异网占用的局部区域。寻路器按层避线，贯通孔全层避让。布局和预提交检查异网线、孔、焊盘。不得把整片参考面声明为专用区。 |
| maxVias | 可选项目预算。统计 zoneMil 内同网过孔中心总数，含信号换层、热孔及缝合孔。需要区分用途时先缩小区域，逐孔核实，禁止自动删孔。 |

| role | 决策与必核项 |
|---|---|
| reference | 按相邻物理层选面，多个候选用 protect 网名数组指定，换层时逐段覆盖。检查回流过孔、隔离和分割。[TI 高速布局说明](https://www.ti.com/lit/an/spraar7j/spraar7j.pdf#page=14)讨论跨分割引起的回流绕行。 |
| power | 填 minMm2、minNeckMm、loadEvidence，附铜厚、负载、压降、温升及孔能力。两锚点默认直线，弯折或多负载填 corridors，如 `[{"from":"源脚ID","to":"负载脚ID","viaMil":[[120,200],[180,260]]}]`。viaMil 是拐点坐标。每段按统一设计宽度检验。宽度不同的支路分项登记。 |
| thermal | 填 pad、process、minMm2。先查裸露焊盘真实归属，再定实连或热焊盘、阻焊、钢网、导热孔和工艺。[LM1117 引脚表](https://www.ti.com/lit/ds/symlink/lm1117.pdf#page=3)中 TAB 为输出。封装压孔审批仍按原工艺门禁。 |
| switch | 填 maxMm2，控制开关回路和电场耦合。[TPS54302 布局章节](https://www.ti.com/lit/ds/symlink/tps54302.pdf#page=21)说明 VIN 和 GND 需要低阻连接，SW 需短且足宽。根据所选器件确定局部铜边界。 |
| sensitive | 反馈、补偿和基准优先独立走线。确需铜区时写 sensitiveReview。载流铜另有同网采样脚时在供电项写 sense 和 senseEvidence，采样脚不能作载流锚点。分网采样在各自网络记录。[TPS51200-EP 布局说明](https://www.ti.com/lit/ds/symlink/tps51200-ep.pdf#page=25)示范从输出电容单独采样。 |

### 高速信号换层

仅当已有工程走线确实在同一贯通孔中心跨层，才允许从参考投影中扣除局部圆形避空。此时在该 reference 项的 transition 对象中写 clearanceMil（实际孔环外缘至参考铜的间距）、maxReturnMil（项目允许的回流孔中心距）和 evidence（板厂规则及回流设计依据）。程序按回读外径与间距计算避空半径，检查附近同参考网的贯通孔及其在主区的连通性。超出圆形避空的缺口仍拦截。避空覆盖整段、无回流依据或几何无法确认时不能签核。复核实际回流路径和换层耦合。

## 制造证据

- check 的 plan 检查网络选择、用途、层和范围。placement 增加实际锚点、载流路径端点、专用区占用和孔预算。final 增加实际填充、同版 Gerber、锚点连通、无锚实心区、面积与投影。退出码 0、1、2 分别对应专项通过、发现冲突、证据不足。plan 子命令仅输出草案。
- 终检只读同版快照内绑定的制造文件。额外提供的 Gerber 与绑定内容不符时只能做离线诊断。支持绝对坐标、毫米制、4.5 格式的受支持绘图指令，按实际层序映射 GTL、G1…、GBL。中心探针和 0.02 mm 扫描线估算连通铜面积，含同区焊盘及线，未扣钻孔。跨版、无法解析或投影宽度不足两个步长时标缺测。
- NECK 检查计划走廊每一段的圆头带宽是否在同一锚点连通区内。REFERENCE_SPLIT 沿实际走线宽度投影到相邻参考面，覆盖 highSpeed.pairs、groups、protect 和常见 DDR、DQ、CLK 名称。局部开窗、端部避空和换层出口须结合 CAM 复核。测量不能证明最佳替代路径、阻抗、载流或温升。弧线、盲埋孔、复杂异形、特殊工艺和实际采样路径须另核。
- 错误码查询用 `node tools/pcb-copper.mjs why 代码`。缺测先补证据，冲突先修该层该支路，比较差异后重算。每次只带入一个失败码和相关对象。严禁为过检查改阈值、整板清线或反复补孔。
