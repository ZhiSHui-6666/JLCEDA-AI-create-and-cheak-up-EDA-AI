# CLI EDA 2.0.0 发布说明

本版包含 23 个 DSH 技能、18 个电路拓扑、原理图及 PCB 模块检索工具、离线试排工具与自动检查。适配目标为 DSH V4.1 Flash，真实图纸需在安装的 EDA 版本中独立核验。

## 原理图变化

- 版式方案成为布局、布线和回读检查的共同依据。图幅、标题带、框间、器件、引脚、标注和线段使用统一的[间距设置](schematic-layout.md#分区约束)。
- 现场检查带上 `--layout 方案.json`。只有实际位置和目标分区匹配，才能确认归属。缺少方案或几何时，现场检查返回 2。分区页的布线写入也需要方案。
- 允许整页重算时用 `plan --reflow`。限定局部修改时用 `repair --only 位号`。关注所有有问题的未锁定器件时用 `repair --only auto`。修复工具输出位置与框线差异，执行修改后需要新的快照。
- 旧版方案应重新检查 area、keepouts 和 title。名称与图纸标题保持一致。自动几何检查不涵盖实际字形、线宽、装饰图形语义及电气正确性。

## 发布范围

公开内容按[文件清单](../tools/github-files.json)逐项选取。保留功能模块名称、编号映射、经验规则、合成演示、工具和模板。演示仅用于学习流程。原始项目、培训材料、私有库与本地经验、用户截图、配置、令牌、个人路径、运行记录和临时文件不随包分发。默认电源拓扑已记录连接和使用条件。

GitHub 仓库根目录应直接包含 README.md、AGENTS.md、package.json、.dsh、docs、lib、tools、examples、test 和启动器等文件。解压到独立空目录后上传其中的内容，保留以点开头的目录与文件。不要上传本机工作区、个人配置、原始素材或整个 dist 目录。

## 本地复现

在仓库根目录运行。打包使用 Python 标准库和 Node.js，公开样例无需外部资料。首次索引自己的 PDF 时另装 pypdf。

```powershell
npm test
npm run test:python
npm run pack:github
```

打包工具将逐条验证清单、路径、JSON、示例配置、文本特征、文档链接和演示数据，再从临时目录解压回测。成功后在 dist 生成 ZIP 及 SHA-256 文件。可用 `Get-FileHash -Algorithm SHA256 -LiteralPath dist/cli-eda-2.0.0-github.zip` 核对。更新公开内容时请先检查授权范围并维护清单。
