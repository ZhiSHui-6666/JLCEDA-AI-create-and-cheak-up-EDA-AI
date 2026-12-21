# CLI EDA 2.1.0 发布说明

> 历史版本和字段示例。实际操作使用 [2.7 当前步骤](release-2.7.md)，不要按旧示例清页、直接写线或省略现场证据。

面向 DSH V4.1 Flash，包含 24 个技能及 18 个拓扑示例。保留 [2.0 分区检查](release-2.0.md)，新增模块连线、器件标准化及 PCB 层数决策。

## 从 2.0 升级

1. 按 [2.1 原理图流程](schematic-flow.md)重新采集现场，补入真实脚号、主链、支路及逐位号选型记录。旧方案仍可只做几何检查。原理图完整门禁传 --layout、--intent 和 --parts，复核未通过的供应商编号警告。普通信号不能使用 --per-pin。
2. 使用 [PCB 层数决策](pcb-tools.md#先确定层数与布线范围)核实原板和目标层数。完整 PCB 门禁新增 --stack。新板未约定层数先试双层，既有板不自动增减层。局部工具仅生成候选。
3. 保留本机 Projects、配置、私有知识库和项目记录。公开包按[文件清单](../tools/github-files.json)构建，仅带自编的演示数据。真实器件 UUID、参数、叠层和板厂约束由目标项目提供。解压后把包含 README 和隐藏 .dsh 的目录内容作为仓库根目录。

## 验证与复现

在仓库根目录运行 `npm test`、`npm run test:python` 和 `npm run pack:github`。打包会在独立目录重建公开演示、试走信号、核对层数样例并运行测试。成功后在 dist 输出 ZIP 和 SHA-256。使用 `Get-FileHash -Algorithm SHA256 -LiteralPath dist/cli-eda-2.1.0-github.zip` 核对摘要。

验证范围为离线案例、模拟读写和发布包自检。没有在真实项目上运行 DSH V4.1 Flash 或自动修改原理图、PCB。现场仍需保存重开、逐脚网表、DRC、导出图及独立审查。
