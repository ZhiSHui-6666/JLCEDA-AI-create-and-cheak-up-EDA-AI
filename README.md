# CLI EDA 2.3 · 嘉立创 EDA 专业版绘图技能

**#嘉立创EDA AI生态热身赛**

通过嘉立创 EDA 专业版自带的 CLI 和本机 MCP HTTP 服务，辅助设计原理图、检查网表、规划 PCB 布局和复核布线。仓库包含 24 个技能、18 个电路拓扑示例、配套脚本与离线测试。Node.js 工具无需安装 npm 依赖。

版本 **2.3.0**。适用于 Windows、Node.js 20 及以上版本。离线示例无需登录、连接编辑器或安装 npm 包。PCB 装配检查、测试、建库与打包另需 Python 3.10 及以上版本。

## 先跑通一个离线示例

公开仓库附带自编的[原理图版式演示](.dsh/knowledge/demo/schematics.html)和[PCB 检索演示](.dsh/knowledge/demo/catalog.html)。下载后在浏览器里打开 HTML 即可交互查看。以下命令在仓库根目录运行，生成的 JSON 和 SVG 使用新文件名。

```powershell
node tools/sch-layout.mjs search 信号指示 --demo
node tools/sch-layout.mjs plan examples/sch-quickstart.json --demo --out _artifacts/plan.json --svg _artifacts/preview.svg
node tools/sch-layout.mjs check _artifacts/plan.json
node tools/knowledge.mjs summary --demo
```

## 版本更新

主线从 0.1.0（一代）起步，依次发布 [2.0.0](docs/release-2.0.md)、[2.1.0](docs/release-2.1.md)、[2.2.0](docs/release-2.2.md)、[2.3.0](docs/release-2.3.md)。

| 版本 | 主要更新 |
|---|---|
| [2.3.0](docs/release-2.3.md) | 新增 [PCB 装配与布线检查](docs/pcb-quality.md)：模型干涉、丝印冲突、阻焊开窗与焊盘压孔；原理图主链与支路、选型按位号核对；先核实 PCB 层数与布线范围，整板自动布线默认禁止。 |
| [2.2.0](docs/release-2.2.md) | 原理图导出同版 SVG 做线组检查（网名压线、重描、绕行）；PCB 用层与内层回流复核；门禁与进度队列统一带 `--stack`。 |
| [2.1.0](docs/release-2.1.md) | 模块内实体连线与主链、支路；器件标准化（供应商编号冲突阻断）；PCB 层数决策；技能增至 24 个。 |
| [2.0.0](docs/release-2.0.md) | 原理图版式方案成为布局、布线和现场检查的共同依据；分区与间距约束；局部修复 `repair --only`；技能 23 个、拓扑 18 个。 |
| 0.1.0（一代） | 初版：10 个技能、15 个拓扑示例、59 个文件；原理图与 PCB 基础门禁、整页布线、器件搜索。 |

### 与一代 0.1.0 相比多了什么

- **技能 10 → 24 个**：新增 `schematic-placement`、`schematic-routing`、`schematic-repair`、`schematic-scoring`、`schematic-visual-check`、`schematic-layout-patterns`、`schematic-memory`、`pcb-placement`、`pcb-routing`、`pcb-pouring`、`pcb-repair`、`pcb-layout-patterns`、`easyeda-learn`、`eda-execution`。
- **工具脚本 10 → 22 个**：新增 `sch-layout.mjs`（试排/检查/修复/信号链）、`pcb-plan.mjs`（层数决策）、`pcb-snapshot.mjs`、`pcb-quality.mjs`、`pcb-progress.mjs`、`pcb-audit.mjs`、`pcb-focus.mjs`、`knowledge.mjs`、`memory.mjs`、`learn.py`、`build_demo.py`、`package_github.py`。
- **库 5 → 23 个文件**：版式几何、走线与线组检查、网表拓扑、装配与布线质量、层数决策等（`lib/sch-*.mjs`、`lib/pcb-*.mjs` 及 Python 辅助脚本）。
- **文档 2 → 10 篇**：新增 `docs/pcb-quality.md`、`docs/pcb-tools.md`、`docs/schematic-flow.md`、`docs/schematic-layout.md` 和 2.0～2.3 发布说明。
- **示例 2 → 13 个、测试 2 → 10 个**：离线版式、信号链、层数、装配样例与回归测试。
- **拓扑示例 15 → 18 个**：新增 `buck-sy8088aac`、`buck-tps5430-q1`、`ldo-me6217c33m5g`。
- **知识库与记忆库**：`.dsh/knowledge/`（模块目录、索引与离线演示 HTML）、`.dsh/memory/`（按阶段检索的经验）。
- **发布文件 59 → 148 个**。

## 2.3 重点功能

- [装配与布线复核](docs/pcb-quality.md)检查实体模型、丝印冲突、阻焊开窗及焊盘压孔。模块范围、朝向、关键脚距和布线预算可按项目设定。布局确认及正式布线前先取带 `--assembly` 的快照。

- 导出 SVG 后逐组比对线段，定位网名压自身导线、同组重描和疑似绕线。检查报告提供可复核的文字位置建议。
- [原理图主链与支路](docs/schematic-flow.md)会用真实引脚试走区内信号，拦截逐脚短桩、同区重复网标和越出图纸的文字。选型与落图按位号核对，供应商编号冲突阻断交付。
- [PCB 层数与布线范围](docs/pcb-tools.md#先确定层数与布线范围)先核实用户要求和原板叠层。新板无指定层数时先评估双层。建板后核对计划层数、编辑器读数、启用层、物理叠层、规则和实际用层。整板自动布线默认禁止。

```powershell
node tools/sch-layout.mjs plan examples/sch-signal.json --intent examples/sch-signal-intent.json --out _artifacts/signal.json --svg _artifacts/signal.svg
node tools/sch-layout.mjs check _artifacts/signal.json --intent examples/sch-signal-intent.json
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

- [PCB 模块库](.dsh/knowledge/INDEX.md) 按功能模块组织，支持按型号和网络查布局、分层走线、版本对照与资料页。将资料放到 `PCB设计基础/` 后运行 `python -X utf8 tools/learn.py`。首次处理 PDF 需 Python 的 `pypdf`。本机目录生成在 `.dsh/knowledge/local/catalog.html`。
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
   node tools/eda-selfcheck.mjs --status
   ```

5. 在能够读取这些环境变量的助手终端中，先尝试只读任务，例如「按 easyeda-design 检查当前文档身份，列出原理图元件与网络数量」。要看实时绘制，请选择可见的 EDA 窗口。首次写入建议使用工程副本。

如果默认端口 3030 被占用，可关闭旧版服务窗口，或在仓库根目录的 `config.local.json` 中设置其他空闲端口，例如 `{"port": 3031}`。启动失败时窗口会停留并显示原因。详见 [连接排障](docs/cli.md) 和 [配置模板](config.example.json)。请勿提交令牌、日志、客户图纸和本机设置。

## 常用命令

| 用途 | 命令 |
|---|---|
| 搜立创器件库 | `node tools/parts-search.mjs "<料号或关键词>"` |
| 原理图自动门禁与逐脚网表 | `node tools/sch-gate.mjs --layout <方案.json> --intent <引脚意图.json> --parts <选型.json> --pages 1` |
| 原理图布局检查 | `node tools/sch-lint.mjs` |
| 单独比对网表 | `node tools/sch-net-verify.mjs <引脚意图.json>` |
| 导出原理图 SVG | `node tools/sch-export.mjs` |
| 原理图整页布线方案 | `node tools/route-nets.mjs <引脚意图.json> --layout <方案.json>` |
| 已有导线页面的重布方案 | `node tools/route-nets.mjs <引脚意图.json> --layout <方案.json> --wipe` |
| PCB 采集含装配证据的本地快照 | `node tools/pcb-snapshot.mjs 现场.json --assembly --stack 层数决策.json` |
| PCB 布局确认前检查 | `node tools/pcb-quality.mjs 现场.json --partial --stack 层数决策.json --out 布局诊断.json` |
| PCB 完整连接与几何自动检查 | `node tools/pcb-gate.mjs --stack <层数决策.json>` |
| PCB 布线中几何检查 | `node tools/pcb-gate.mjs --partial --stack <层数决策.json>` |
| PCB 按网络和层验证线宽 | `node tools/pcb-gate.mjs --stack <层数决策.json> --widths <线宽规则.json>` |
| 通用自查 | `node tools/eda-selfcheck.mjs` |
| 离线回归 | `node --test` |

原理图整页布线目前用于单原理图页工程，默认只生成方案。核过预览与目标页后，可加 `--apply` 写入。已有导线和旗标的页面同时使用 `--wipe --apply` 时会先清除这些对象。写入中断后先回读，输出的 `partialChanges` 表明页面可能已有部分改动。布线完成会保存和逐脚复核，另按流程完成重开后读回与视觉检查。

自动门禁的退出码为 0 通过所列自动项，1 有失败项，2 缺测或执行失败。打样须另外完成 [十二类 PCB 审查](.dsh/skills/check-pcb/SKILL.md)，发布流程见 [发布技能](.dsh/skills/release/SKILL.md)。

[CLI 约定和排障](docs/cli.md) · [工作流与阶段验收](docs/workflow.md) · [技能入口](.dsh/skills/easyeda-design/SKILL.md) · [引脚示例](examples/net-intent.json)

## 测试和源码发布

运行 `npm test` 和 `npm run test:python`。涉及本机实例的测试仅在本机库存在时运行。运行 `npm run pack:github` 可从[公开文件清单](tools/github-files.json)重建发布包。详见[版本说明和发布检查](docs/release-2.3.md)。

## 实例以及后续升级方向
当前这个版本已经通过Dshv4.1flash1214这个模型的实例，绘制二层板用时约2小时30分钟-3小时，消耗额度大约10RMB-14RMB,四层板待测。该版本是针对dsh这个模型的优化板本，后续依旧会对这个版本进行决策层面以及布局布线层面的优化。同时这个版本后续将会出支线版本，该版本是没有元器件和原理图库的，可以通过自建原理图库和元器件库达到想要的PCB绘制效果，如6层板及以上的板，不想要低层板的一些规则限制，可以使用这个无约束版本自行定制。

## 许可

[MIT License](LICENSE) 适用于本仓库代码与文档。嘉立创 EDA 客户端、工程和第三方元件库需另行获取。
