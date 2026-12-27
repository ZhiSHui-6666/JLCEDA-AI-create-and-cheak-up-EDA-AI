# 原理图与 PCB 模块导航

**4.2 [专项库](../../docs/specialists.md)**　原理图、器件布局、球阵扇出、分层、差分与总线、电源铺铜、工艺和局部返工共用模块编号。用 node tools/knowledge.mjs specialists bus --module ddr3-dual --layers 6 --tech through --limit 1 查询。

用 `node tools/knowledge.mjs search DDR3 --grade Q1 --bga --limit 3 --public` 找有走线的球阵候选。用 `node tools/knowledge.mjs profile '双片 DDR3 存储模块 · 焊盘扇出' --public` 读取分层统计与证据等级。Q0 只作拓扑参考。Q1 包括局部练习，无需把它当成已验收产品。查看[分类与提取方法](../../docs/release-3.0.md#先判用途再脱敏)。

**铺铜规划** 先用 `node tools/pcb-copper.mjs cases PMIC --limit 3` 取当前模块，`rules --role power` 查看用途，`why NECK` 查反例。见[使用说明](../../docs/pcb-copper.md)。内置[187 条公开定义](copper/cases.json)、[决策规则](copper/rules.json)和[反例](copper/counterexamples.json)。网名编号不代表实际用途。没有命中时按手册和工程条件继续。

可直接离线检索。按[设计流程](../../docs/release-3.0.md#开始设计)核实当前模块和证据。新增资料经授权后建库。

带公开案例的发布包提供 `public/catalog.html` 和 `public/schematics.html`。普通设计依次使用本机库、公开脱敏库、合成演示。加 `--public` 可单独查公开库。保留[原理图演示](demo/schematics.html)和[PCB 演示](demo/catalog.html)供 `--demo` 验证。

先运行 `node tools/knowledge.mjs summary`。如返回 `synthetic: true`，核对是否指定了演示参数及已安装的数据集。不要据此要求重建、撤回布线或读取其他目录。授权使用公开案例时可执行以下命令。

```powershell
node tools/knowledge.mjs search DDR3 --routed --public --limit 3
node tools/knowledge.mjs net '四片 DDR3 存储模块 · 菊花链布线' DRAM_SDQS0 --public --limit 4
node tools/sch-layout.mjs search DDR3 --public --limit 3
```

公开库按模块重编标识。未知网名、脚号及位号用局部编号表示，跨模块不按编号配对。仅保留部分器件系列、数值与封装，未保留的字段为空。几何和连通关系供学习，不直接用于物料选型、复制旧坐标或证明布线质量。原始文件、文档正文、自由批注和本机记忆不随库发布。`docs` 和 `page` 的资料页仅在有相应资料的本机库中可用。

## 原理图版式

打开本机原理图版式库 `local/schematics.html`，按模块、型号或网络查找。版式图显示原点、位号、线段和旗标，点击器件查看相对位置。相同模块的重复版式合并展示。原理图与 PCB 分别按 10 mil 和 1 mil 记录。

```powershell
node tools/sch-layout.mjs search RS485 --limit 3
node tools/sch-layout.mjs focus 'DC-DC 降压模块' U6 --limit 4
```

按[试排工具说明](../../docs/schematic-layout.md)映射位号。仅把版式用于几何参考，局部相邻无法证明电气归属。符号、引脚号、规格和值按目标实库核对。两类工程格式的 Y 轴统一为向上，原点可不同。版式编号按当前目录生成，项目快照保留稳定检索 ID 与内容哈希。

## PCB 版式

打开本机 PCB 模块库 `local/catalog.html`，在左侧选功能模块，在右侧切换板框、拓扑或布线版本。可以按层、走线和网络筛选，滚轮缩放、拖动平移、点击元件查看脚网。示意图画元件原点、直线和孔，未绘制实际封装、铜面、圆弧或板框。

## 按模块查布局和网络

从仓库根目录运行。可用唯一模块名、完整版本名或原案例编号定位。若有多个版本，先用 search 选取。PowerShell 用单引号保护含空格或 `$` 的名称。

```powershell
node tools/knowledge.mjs summary
node tools/knowledge.mjs search 电源管理模块 --routed --layers 4 --limit 2
node tools/knowledge.mjs show 'PMIC 电源管理模块 · 多路供电与铺铜' VDD
node tools/knowledge.mjs near 'PMIC 电源管理模块 · 多路供电与铺铜' U21 --limit 6
node tools/knowledge.mjs net 'PMIC 电源管理模块 · 多路供电与铺铜' VDD_LOGIC --limit 4 --offset 0
node tools/knowledge.mjs compare 'SDRAM 与 Flash 存储模块 · 未布线' 'SDRAM 与 Flash 存储模块 · 菊花链布线'
node tools/knowledge.mjs docs 反馈
node tools/knowledge.mjs page aef02f446667 21
```

`search` 按模块、主要芯片、网络、主题和原理图模块筛选，同时返回[主题与查证页](topics.json)。查询词用空格分隔且需全部命中。相同提取内容显示别名。`--routed` 仅要求存在带网络的铜层线或弧。`show` 可按料号或网络片段过滤。`near` 提供相对元件原点和共网，不推断实际焊盘净距。`net` 的引脚、段、孔独立分页，直线长度不含圆弧、过孔和覆铜。资料页码从 1 开始，DOCX 按文档、PPTX 按幻灯片。图片页或公式需打开原件核对。

## 模块目录

| 功能模块 | 代表器件 | 优先观察 |
|---|---|---|
| PMIC 电源管理模块 | RK809-5 | 比较缺 U21 的外围布局和有 U21 的版本。查 VDD_LOGIC 的线、孔与铜区。C111、C116、C126、R41、R42、R43 在两版均有两端同网记录，待核原理图 |
| USB 供电模块 | MT9700 | U2、U3 对应两路 5 V 输入，未见带网走线 |
| DC-DC 降压模块 | TPS54302、TLV62569 | 核对各路反馈和取样端，未见带网走线 |
| 蓝牙与语音控制模块 | STM32F103、JQ8900、HC-05 | 核对串口、音频、晶振及 USB 走线 |
| RGB 与 LVDS 显示模块 | D133EBS | 比较各版 USB_DP 和 USB_DM。U2、U4 是 SY8088IAAC，和默认模块 SY8088AAC 区分 |
| 单片 SDRAM 存储模块 | LPC3250 | 对照 U1 与 U16 的连接 |
| 双片 SDRAM 存储模块 | LPC3250 | 对照 U16、U17 的位置和信号分支 |
| SDRAM 与 Flash 存储模块 | LPC3250 | 61 个器件的位置或角度变化。查 D0 的 3 个脚、38 段直线和 2 个孔，再查 SDR_CLK |
| 双片 DDR3 存储模块 | RK3066 | 优先检查焊盘扇出 |
| 四片 DDR3 存储模块 | i.MX6Q | 看 DRAM_SDQS0 与 DRAM_SDQS0_B。两份未布线预设的几何相同，不能据预设名称认定实际拓扑 |
| FPGA 工业通信模块 | XCZU5EV | 按 U1、U13、U14 和 D0_LDQSP/N 追查扇出与换层。不同版本实际启用层数不同 |
| FPGA 音视频接口模块 | XC7Z020 | 比较大小板框及音频、HDMI 和摄像头接口 |
| FPGA 双网口模块 | XC7Z030 | 比较大小板框，查以太网与 PHY 相关网络 |

模块名描述板上主要功能，切换版本时仍显示整块板。名称和版本在[模块命名表](modules.json)维护，重新建库时自动应用。未归类的新板先列入“待分类模块”。全部来源为 `source-only`。无实际板厂、样机或测试证据，不推定质量等级、布通、量产或可直接沿用。默认电源优先级仍按[电源拓扑](../skills/easyeda-design/library/modules/README.md#默认电源模块)执行。

## 建库和复核

1. 把授权资料放到根目录 `PCB设计基础/`，保留展开的独立文件。运行 `python -X utf8 tools/learn.py` 或 `npm run learn`。推荐 Python 3.10 以上，首次提取 PDF 需当前解释器有 `pypdf`。其他格式及已缓存 PDF 仅用标准库。仅限本仓库固定资料目录，每次按整目录重建活动索引。
2. 若学习当前已打开的板，先按[执行步骤](../skills/eda-execution/SKILL.md)核对目标。用 `node tools/pcb-snapshot.mjs "PCB设计基础/案例名.pcb-snapshot.json"` 保存到新文件，再重建。快照和导出工程都按独立输入计数。
3. `local/index.json` 用 SHA-256、文档身份和检索编号溯源。仅按功能模块、版式或版本命名，不保留原板名、来源路径或原页名字段。维护[原理图分类](schematic-modules.json)、[资料命名](reference-names.json)和[PCB 分类](modules.json)后重建。原理图按检索编号归类，新增资料先查待分类模块，核对器件、网络和功能后再登记。V3 合并日志时优先较大 ticket，同票优先较小 client，过滤删除记录。板端脚网不能替代原理图网表。
4. 退出码 2 时查 `summary` 的 incomplete。先确认原件可读及所需依赖。只索引活动清单，历史缓存可留作本机证据。资料目录、生成文件和本地经验均由 Git 忽略，勿提交项目或个人资料。
5. 运行 `python -B -X utf8 -m unittest discover -s test -p "test_*.py"` 校验提取和本机索引，`node --test` 校验检索、规划与进度。更新案例时核对拓扑、实际层、资料页与目标设备手册，避免把练习题指标固化。
