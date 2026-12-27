# CLI EDA 4.4.1 · 嘉立创 EDA 专业版绘图技能

[4.4.1 立创库选型与换料](docs/parts-3d.md)　先核电气与封装，再查模型绑定及元数据。普通料缺绑定时局部重选，保留指定料。网表同步复用已核选型表，落板后导出装配复验。

[4.4 操作入口](docs/release-4.4.md#44-现场流程)　先核全图、网标归属与原始层数。试排时同时比较端接、扇出和装配。单页通过或局部受限，继续独立项。

**专项库**　[30 类模块、79 个去重案例与使用示例](docs/specialists.md)。运行 node tools/route-engine.mjs library 可查看八库目录。本地引擎会按模块、实际层序和工艺筛选，未命中可沿原流程画板。

**#嘉立创EDA AI生态热身赛**

**[4.4.1 新建工程、分页与网表同步](docs/project-flow.md)**　可从空闲桥接会话初始化工程，自动绑定首页，批量管理分页。原理图检查通过后，一条命令处理同板同步和逐脚回读。已有 PCB 先比对差异。工具不会关闭其他工程。

[4.4.1 执行与验收](docs/continuous.md)支持同图册自动切页、关联 PCB 激活、等效件核验、局部恢复和阶段自动检查。

通过嘉立创 EDA 专业版自带的 CLI 和本机 MCP HTTP 服务，辅助设计原理图、检查网表、规划 PCB 布局和复核布线。仓库包含 29 个技能、18 个电路拓扑示例、配套脚本与离线测试。Node.js 工具无需安装 npm 依赖。

版本 **4.4.1**。适用于 Windows、Node.js 20 及以上版本。离线示例无需登录、连接编辑器或安装 npm 包。PCB 装配检查、测试、建库与打包另需 Python 3.10 及以上版本。

**4.4 运行入口**　[设计原则](CONSTITUTION.md) · [局部恢复](docs/release-4.4.md#局部恢复) · [维护和回归](UPGRADE.md) · [更新日志（2.3.0 至 4.4.1）](CHANGELOG.md)

丝印暂留待办，完整验收仍检查。差分对支持有依据的引出段，受阻时保留独立组的试算结果。仅明确授权的测试板可暂记特定模型配准失败。运行 `npm run release:check` 可复核策略和行为。验证使用合成板，实际板上的时间、Token 和完成度需另行实测。

## 快速开始

**已有原理图可以直接在同一工程画 PCB。** 打开原理图页，让助手按 [同工程画板](docs/release-4.4.md#同工程画板) 或 [可复制提示词](docs/current-pcb-prompt.md) 执行。已有关联 PCB 时沿用，缺少时在原 Board 创建。直接编辑当前页用 `node tools/workspace.mjs bind`。

随包包含 [29 个 PCB 案例](.dsh/knowledge/public/catalog.html) 和 [103 页原理图](.dsh/knowledge/public/schematics.html)。解压后即可在浏览器打开两个 HTML 目录，也可直接运行 `node tools/knowledge.mjs search DDR3 --routed --limit 3`。

## 先跑通一个离线示例

公开仓库附带自编的[原理图版式演示](.dsh/knowledge/demo/schematics.html)和[PCB 检索演示](.dsh/knowledge/demo/catalog.html)。下载后在浏览器里打开 HTML 即可交互查看。以下演示在仓库根目录运行。重复试排时使用新的输出文件名。

```powershell
node tools/sch-layout.mjs search 信号指示 --demo
node tools/sch-layout.mjs plan examples/sch-quickstart.json --demo --out _artifacts/demo/plan.json --svg _artifacts/demo/preview.svg
node tools/sch-layout.mjs check _artifacts/demo/plan.json
node tools/knowledge.mjs summary --demo
```

## 4.3 重点功能

- [指定验收点](docs/continuous.md#验收点)支持“原理图完成后先看”和“布局结束再停”。本轮已经委托布局布线时，技术检查由助手执行。
- [联合试算](docs/route-engine.md#43-队列与重试)保留失败证据并继续后续组，自动调整网格、通道和出口引导。按 ID 区分未试和受阻。验收点前可以离线计算，正式写入仍单支路复核。
- 用 `npm run test:engine` 检查引擎和新场景。测试统计反映合成样例，具体工程布通率、耗时与 Token 需在同条件下测量。

**[本地布线引擎](docs/route-engine.md)** 供 DSH V4.1 Flash 和其他可运行本地命令的模型使用。输入板快照和分层决策，返回 JSON、候选队列与失败原因。支持全局通道分配、选择性扇出、差分和字节组、同优先级局部重排与可复用试算。无需训练模型或调用在线服务。

```powershell
node tools/route-engine.mjs solve examples/pcb-joint.json --stack examples/pcb-joint-stack.json --state _artifacts/demo/engine41.route-state.json
node tools/route-engine.mjs cases PAIR_ENTRY
npm run test:engine
```

合成案例应返回 READY-FOR-REVIEW 和 8 条离线候选。真实板仍按同版账本验收与单支路回读。

**[双片存储与差分演练](docs/pcb-joint.md)** 在布局确认前同时验证时钟对、地址主干和选通线。按脚检查负载、实际用层和差分间距。BGA 根据可用出口选择直引或换层，保护外圈走线空间。正式提交每次仅一条支路。

- 布局确认前用 solve，共用临时几何。确认后 survey 和 next，核对新快照再取下一条。普通双层保留原有简明流程。
- 按阶段工作量分配搜索额度，为其他关键组保留资源。stats 提供分组消耗和提交耗时，report 从实际飞线重算剩余网络。
- 现场写入和同批读取合并，保留逐批校验、DRC、独立保存和末次回读。没有对实际工程耗时或时序作保证。

多层和球阵板在布局确认前先按层估算拥塞、分配网络组、验证出口并试算关键飞线。布局与正式布线共用缓存，分阶段记录搜索量。详见[分层与试算](docs/pcb-routing-plan.md)和[同工程提示词](docs/current-pcb-prompt.md)。

- 公开库保留 29 个 PCB 案例，其中 14 个 Q0、15 个 Q1，尚无独立完工或实测依据。Q1 可能只有扇出。
- 铺铜用途先分析后脱敏。187 条定义中 16 条匹配引脚表，156 条仅有网名线索，15 条需继续复核。
- `node tools/knowledge.mjs search DDR3 --public --grade Q1 --bga --limit 3` 按等级和封装查案例，`profile` 查看各层用线统计。

### 铺铜与局部布线

**布局前先定铜区，布线时保留通道，重算后检查实际连接。** [铺铜决策与检查](docs/pcb-copper.md)包含 8 个脱敏模块的 187 条定义、6 类决策和 14 类可复现反例。成品轮廓仅供参考。以下命令可在解压后直接使用。

```powershell
node tools/pcb-copper.mjs cases PMIC --limit 3
node tools/pcb-copper.mjs rules --role power
node tools/pcb-copper.mjs why REFERENCE_SPLIT
node tools/pcb-copper.mjs check examples/pcb-copper.json --stack examples/pcb-copper-stack.json --stage placement
```

[4.3 操作与迁移说明](docs/release-4.4.md)面向 DSH V4.1 Flash。整合同工程画板、公开脱敏案例和工程归属核对，延续器件标注检查、原页保护、分层核验与单支路提交。原理图按实际模板识别标题栏，比较分区覆盖率。以下四层示例先试算，随后用相同分支检查缓存。顶层直达受阻，候选经过已分配的内层。示例缺少装配验收证据，只能离线演练。

```powershell
node tools/pcb-preflight.mjs
node tools/pcb-work.mjs probe examples/pcb-local.json --stack examples/pcb-routing-stack.json --input examples/pcb-routing-probe.json --state _artifacts/demo/demo.route-state.json
node tools/pcb-work.mjs ready examples/pcb-local.json --stack examples/pcb-routing-stack.json --state _artifacts/demo/demo.route-state.json
node tools/pcb-work.mjs survey examples/pcb-local.json --stack examples/pcb-routing-stack.json --state _artifacts/demo/demo.route-state.json
node tools/pcb-work.mjs branch examples/pcb-local.json --stack examples/pcb-routing-stack.json --input examples/pcb-routing-probe.json --state _artifacts/demo/demo.route-state.json
node tools/pcb-work.mjs stats --state _artifacts/demo/demo.route-state.json
```

- TPS5430-Q1 旁路距离由实际铜边计算，INA333 增益支路和电源局部网络核查换层预算。试排比较每个允许朝向。工艺例外需独立确认。
- 局部 A* 先筛无效端点，多个候选共用搜索上限。已铺铜时可据实心填充筛选主地目标。

- [装配与布线复核](docs/pcb-quality.md)检查实体模型、丝印冲突、阻焊开窗及焊盘压孔。模块范围、朝向、关键脚距和布线预算可按项目设定。布局确认及正式布线前先取带 `--assembly` 的快照。

- 导出 SVG 后逐组比对线段，定位网名压自身导线、同组重描和疑似绕线。检查报告提供可复核的文字位置建议。
- [原理图主链与支路](docs/schematic-flow.md)会用真实引脚试走区内信号，拦截逐脚短桩、同区重复网标和越出图纸的文字。选型与落图按位号核对，供应商编号冲突阻断交付。
- [PCB 层数与布线范围](docs/pcb-tools.md#先确定层数与布线范围)先核实用户要求和原板叠层。新板无指定层数时先评估双层。建板后核对计划层数、编辑器读数、启用层、物理叠层、规则和实际用层。整板自动布线默认禁止。

```powershell
node tools/sch-layout.mjs plan examples/sch-signal.json --intent examples/sch-signal-intent.json --out _artifacts/demo/signal.json --svg _artifacts/demo/signal.svg
node tools/sch-layout.mjs check _artifacts/demo/signal.json --intent examples/sch-signal-intent.json
node tools/pcb-plan.mjs stack examples/pcb-stack.json
```

用合成反例验证层数拦截，以下命令应返回 `BLOCKED` 和退出码 1。仅核对决策文件不能证明现场层数一致。

```powershell
node tools/pcb-plan.mjs stack examples/pcb-stack.json --snapshot examples/pcb-layer-conflict.json
```

## DSH V4.1 Flash 的原理图流程

按[原理图生成技能](.dsh/skills/schematic-drawing/SKILL.md)冻结分区和位号归属。试排会计算元件本体、引脚和文字的占用范围，预留图纸外边距、框间距、标题带和标题栏。布线前核对分区，落图后用 `check 现场.json --layout 方案.json` 比对目标与实际位置。未给方案时，分区归属标为缺测。

[版式工具](docs/schematic-layout.md)可根据实测偏差计算局部修复建议。保留未授权移动的器件和已锁定位置。几何复检、逐脚网表、实际 SVG 目视检查和用户验收分别记录。工具不会自行写入返修结果。

## PCB 与经验库

带公开案例的发布包可以直接查询真实模块。先执行 `node tools/knowledge.mjs summary --public` 和 `node tools/knowledge.mjs search DDR3 --routed --public --limit 3`。原理图用 `node tools/sch-layout.mjs search DDR3 --public --limit 3`。默认优先选择本机库，没有本机库时加载公开库。使用 `--demo` 可查合成演示。公开数据没有原始工程、课件正文和自由批注，未识别的自定义名称使用编号。

维护者经授权后可运行 `python -B -X utf8 tools/export_public_library.py --check` 做离线脱敏检查。确认授权和内容后，改用 `--install` 更新公开案例及清单，再使用 `npm run pack:github` 打包。工具不会向外发送文件。新来源需另外确认发布权限。

- [PCB 模块库](.dsh/knowledge/INDEX.md) 按功能模块组织，支持按型号和网络查布局、分层走线、版本对照与资料页。仅在专门授权的建库任务中，将资料放到 `PCB设计基础/` 后运行 `python -X utf8 tools/learn.py`。首次处理 PDF 需 Python 的 `pypdf`。本机目录生成在 `.dsh/knowledge/local/catalog.html`。
- [记忆与偏好](.dsh/memory/INDEX.md) 按阶段检索经验，隔离未验证内容。项目进度按工程及文档单独记录。
- [PCB 专项工具](docs/pcb-tools.md) 提供局部快照查询、矩形试排、外层 A* 寻路预览、布线与铺铜复核。优先每次只取一个功能区或网络。

## 开始使用

1. 克隆仓库或解压完整源码，保留隐藏的 `.dsh/skills/`、`lib/` 和 `tools/`。在编程助手中打开仓库根目录，先读 [AGENTS.md](AGENTS.md) 和 [设计入口](.dsh/skills/easyeda-design/SKILL.md)。
2. 确认 Node.js 20 或更高版本以及 `lceda-pro.exe` 已加入 PATH，然后在嘉立创 EDA 专业版中打开目标工程和图页。CLI 路径也可通过环境变量 `LCEDA_CLI_EXE` 指定。
3. **双击 [start-mcp-http.bat](start-mcp-http.bat)**。等待 CMD 窗口显示 `[已连接] MCP HTTP` 和 EDA 会话数量。首次启动会在当前用户目录生成随机令牌，仓库内的脚本自动读取。**保持窗口开启，关闭窗口或输入 Q 再回车即可停服。**
4. 在仓库根目录另开 PowerShell，检查目标会话和活动图页。若只有一个会话，可跳过设置 `LCEDA_SESSION_ID`。

   ```powershell
   node tools/sessions.mjs
   $env:LCEDA_SESSION_ID = Read-Host '目标会话 ID'
   node tools/workspace.mjs identify
   ```

5. 明确要求新建工程时从空闲会话直接运行 [project-create](docs/project-flow.md)，绑定前无需 identify。已有工程按[当前步骤](docs/release-4.4.md)核对并选择工作页。普通编辑或进入目标 PCB 后执行 `node tools/eda-selfcheck.mjs --status` 复核。同图册和关联 PCB 使用受控切页，助手自动运行阶段检查。

如果默认端口 3030 被占用，可关闭旧版服务窗口，或在仓库根目录的 `config.local.json` 中设置其他空闲端口，例如 `{"port": 3031}`。启动失败时窗口会停留并显示原因。详见 [连接排障](docs/cli.md) 和 [配置模板](config.example.json)。请勿提交令牌、日志、客户图纸和本机设置。

## 常用命令

文件参数为简写，实际调用请补齐 `Projects/<本轮名称>/` 前缀。

| 用途 | 命令 |
|---|---|
| 搜立创器件库 | `node tools/parts-search.mjs "<料号或关键词>"` |
| 原理图自动门禁与逐脚网表 | `node tools/sch-gate.mjs --layout <方案.json> --intent <引脚意图.json> --parts <选型.json> --pages 1` |
| 原理图布局检查 | `node tools/sch-lint.mjs` |
| 单独比对网表 | `node tools/sch-net-verify.mjs <引脚意图.json>` |
| 导出原理图 SVG | `node tools/sch-export.mjs` |
| 原理图整页布线方案 | `node tools/route-nets.mjs <引脚意图.json> --layout <方案.json>` |
| 当前页的单组原位修复预览 | `node tools/route-nets.mjs <引脚意图.json> --layout <方案.json> --replace-id <线组ID>` |
| PCB 采集含装配证据的本地快照 | `node tools/pcb-snapshot.mjs 现场.json --assembly --stack 层数决策.json` |
| PCB 布局确认前检查 | `node tools/pcb-quality.mjs 现场.json --partial --stack 层数决策.json --state 项目.route-state.json --out 布局诊断.json`，未启用分层的普通双层板省略 --state |
| PCB 完整连接与几何自动检查 | `node tools/pcb-gate.mjs --stack <层数决策.json> --state <项目.route-state.json>` |
| PCB 布线中几何检查 | `node tools/pcb-gate.mjs --partial --stack <层数决策.json> --state <项目.route-state.json>` |
| PCB 按网络和层验证线宽 | `node tools/pcb-gate.mjs --stack <层数决策.json> --state <项目.route-state.json>`，线宽填入 stack.widths |
| 通用自查 | `node tools/eda-selfcheck.mjs` |
| 离线回归 | `node --test` |

原理图布线按当前图页处理，多页按[分页面检查](docs/continuous.md#多页与常用操作)复核全图，默认只生成方案。核过预览与目标页后，可加 `--apply` 写入。已有图只在原页修复，禁止清页。多页按原页面和线组 ID 定点处理。写入中断后先回读，输出的 `partialChanges` 表明页面可能已有部分改动。布线完成会保存和逐脚复核，另按流程完成重开后读回与视觉检查。

自动门禁的退出码为 0 通过所列自动项，1 有失败项，2 缺测或执行失败。打样须另外完成 [十二类 PCB 审查](.dsh/skills/check-pcb/SKILL.md)，发布流程见 [发布技能](.dsh/skills/release/SKILL.md)。

[CLI 约定和排障](docs/cli.md) · [工作流与阶段验收](docs/workflow.md) · [技能入口](.dsh/skills/easyeda-design/SKILL.md) · [引脚示例](examples/net-intent.json)

## 测试和源码发布

在仓库根目录中运行 `npm test` 和 `npm run test:python`。涉及本机实例的测试仅在本机库存在时运行。运行 `npm run pack:github` 可从[公开文件清单](tools/github-files.json)重建发布包。详见[版本说明和发布检查](docs/release-4.4.md)。

## 许可

[MIT License](LICENSE) 适用于本仓库代码与文档。嘉立创 EDA 客户端、工程和第三方元件库需另行获取。
