# 官方 CLI 连接与 API 约定

[4.3 执行顺序](release-4.4.md)统一阶段入口和回读证据。以下说明按当前阶段查阅。

## 会话和配置

在资源管理器中双击 [start-mcp-http.bat](../start-mcp-http.bat) 或 `start-mcp-http.cmd`。启动器只监听本机回环地址。完成 MCP 握手且 `session.list` 返回列表后，窗口显示“已连接”。会话数量是启动时的快照，若暂无会话，请打开 EDA 工程后运行 `node tools/sessions.mjs`。多会话时用 `LCEDA_SESSION_ID` 选择目标。列表仅显示会话 ID，操作前核对选中的活动文档。关闭 CMD 窗口或输入 Q 再回车会停止本次启动的服务。

### 启动排障

- 找不到命令时，在新终端中分别执行 `node --version` 和 `where.exe lceda-pro.exe`。确保资源管理器也能读取对应的 PATH。可将 `LCEDA_CLI_EXE` 设为可执行文件完整路径。
- 端口被占用时，启动器会保留原服务并显示提示。关闭旧服务的 CMD，或在仓库根目录的 `config.local.json` 中设置空闲的 `port`。启动器和脚本按 `LCEDA_MCP_PORT`、配置文件的 `port`、默认值 3030 的顺序选取端口。
- 默认令牌保存在 `%USERPROFILE%\.cli-eda\mcp-<端口>.token`，同一 Windows 用户的脚本按端口读取。请勿分享此文件。若自行设置了 `LCEDA_MCP_TOKEN`，启动器和脚本都要使用相同的环境变量，取消该变量即可恢复自动模式。

`node tools/workspace.mjs identify` 可只读核对当前文档。现场设计用 `node tools/workspace.mjs bind`，已有原理图转 PCB 按[同工程画板](release-4.4.md#同工程画板)操作。配置只用于选择会话和额外核对，不能覆盖绑定。工程路径、工程 UUID 和文档 UUID 可以写入私有 `config.local.json`。检查命令从现有会话选择唯一目标。用户要求新建工程时按[新工程流程](project-flow.md)自动执行。已有工程按用户指定的目标核实。同图册页面使用 workspace focus，关联 PCB 用 use-pcb，助手按[连续执行](continuous.md)核对切换结果。原理图和 PCB 命令会验证活动文档类型，回读时也会核对目标文档。

## 查接口与证据

- 先查本机 `lceda-pro --help`、`lceda-pro --mcp --help`，用 `lceda-pro doc api --class-name SCH_SourcePrimitiveWire` 查签名。MCP 可通过 `lceda-pro.help` 和 `lceda-pro.discover` 查本机能力。MCP 的 `lceda-pro.call` 使用 `session.list` 与 `invoke`，结果区分命令层和 Source 调用层。
- Source API 使用项目 ID、原理图和页名。写后先等 `waitForAllDocsConsistent` 再读画布、导出和 DRC。对于文件夹工程，保存后还要确认 `waitForPersistReady`；明确返回不适用的工程应记录该状态。
- 在有重开验收要求的交付环节，从同一工程重新打开目标页后读回网表并导出新视图。PNG 可能缓存，视觉复核优先使用 SVG 或直接在当前 EDA 页检查。
- invoke 超时可能仍在后台继续。先检查会话、实际图元与文件，再决定是否重试。创建返回的 ID 只用于定位，按坐标、图元和网表核对是否落地。
- 简单读操作用 `return` 回传。动态输入经 `__CLI__.args` 传递。布线按独立组创建，模块内信号用一个带名线组，确需旗标时放在本组端点且不重复命名，网名以导出的逐脚网表为准。

## 文件边界

仓库包含本项目的脚本、技能、模板和示例。安装包、客户端 API 文档、本机运行日志、调试快照与项目文件由各自环境管理。公开前检查实际 staged 文件，项目证据、私有库、配置和令牌留在本机。
