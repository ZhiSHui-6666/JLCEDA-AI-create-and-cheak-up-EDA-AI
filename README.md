# CLI eda · 嘉立创 EDA 专业版绘图技能

**#嘉立创EDA AI生态热身赛**

通过嘉立创 EDA 专业版自带的 CLI 和本机 MCP HTTP 服务，辅助设计原理图、检查网表、规划 PCB 布局和复核布线。仓库包含 10 个技能、15 个电路拓扑示例、配套脚本与离线测试。工具使用 Node.js 内置模块，无需安装 npm 依赖。

版本为 `0.1.0`，面向 Windows 和 Node.js 20 及以上版本。已在嘉立创 EDA 专业版 4.1.128 上验证过从原理图到双面 PCB 的绘图和检查流程。不同版本的 API 请以本机 CLI 帮助为准。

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
| 原理图自动门禁与逐脚网表 | `node tools/sch-gate.mjs --intent <引脚意图.json> --pages 1` |
| 原理图布局检查 | `node tools/sch-lint.mjs` |
| 单独比对网表 | `node tools/sch-net-verify.mjs <引脚意图.json>` |
| 导出原理图 SVG | `node tools/sch-export.mjs` |
| 原理图整页布线方案 | `node tools/route-nets.mjs <引脚意图.json>` |
| 已有导线页面的重布方案 | `node tools/route-nets.mjs <引脚意图.json> --wipe` |
| PCB 完整连接与几何自动检查 | `node tools/pcb-gate.mjs` |
| PCB 布线中几何检查 | `node tools/pcb-gate.mjs --partial` |
| PCB 按网络和层验证线宽 | `node tools/pcb-gate.mjs --widths <线宽规则.json>` |
| 通用自查 | `node tools/eda-selfcheck.mjs` |
| 离线回归 | `node --test` |

整页布线目前用于单原理图页工程，默认只生成方案。核过预览与目标页后，可加 `--apply` 写入。已有导线和旗标的页面同时使用 `--wipe --apply` 时会先清除这些对象。写入中断后先回读，输出的 `partialChanges` 表明页面可能已有部分改动。布线完成会保存和逐脚复核，另按流程完成重开后读回与视觉检查。

自动门禁的退出码为 0 通过所列自动项，1 有失败项，2 缺测或执行失败。打样须另外完成 [十二类 PCB 审查](.dsh/skills/check-pcb/SKILL.md)，发布流程见 [发布技能](.dsh/skills/release/SKILL.md)。

[CLI 约定和排障](docs/cli.md) · [工作流与阶段验收](docs/workflow.md) · [技能入口](.dsh/skills/easyeda-design/SKILL.md) · [引脚示例](examples/net-intent.json)

## 注意事项

该版本在GPT6.2以及6.3完整跑过三次实例确认可用性，在dshV4.1flash模型实例仅跑通过一次，而且并不太顺利，如果使用dsh开发请等待后续优化后的版本，后续版本会去尝试兼容更多小模型。

## 许可

[MIT License](LICENSE) 适用于本仓库代码与文档。嘉立创 EDA 客户端、工程和第三方元件库需另行获取。
