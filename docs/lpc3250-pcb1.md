# LPC3250 四层 PCB1 复现指南

从这个分支开始，可以在没有参考板、原工程和嘉立创EDA客户端的电脑上生成一份可编辑的 `PCB1.epro2`，并用浏览器查看每条网络。下载仓库后，生成和离线校验都可断网执行。第一次使用建议先完成第 1 至 3 步。

[技能入口](../.dsh/skills/easyeda-lpc3250-pcb1/SKILL.md) · [布局基准](../.dsh/skills/easyeda-lpc3250-pcb1/references/placement.md) · [走线与扇出](../.dsh/skills/easyeda-lpc3250-pcb1/references/routing.md) · [拓扑与等长](../.dsh/skills/easyeda-lpc3250-pcb1/references/timing.md) · [供电回路](../.dsh/skills/easyeda-lpc3250-pcb1/references/power.md)

![独立生成的 PCB1 交互图谱。D6 经第二个过孔回到顶层，红圈表示通往 U16.11 的分叉点。](images/pcb1-d6.png)

## 1. 取得完整分支

克隆需要 Git。使用 GitHub 下载 ZIP 时，先切到 `codex/lpc3250-pcb1-layout-skill` 分支，解压并进入包含 `AGENTS.md` 的仓库根目录，跳到第 2 步。请保留完整的隐藏目录 `.dsh/`。

```powershell
git clone --single-branch --branch codex/lpc3250-pcb1-layout-skill https://github.com/ZhiSHui-6666/JLCEDA-AI-create-and-cheak-up-EDA-AI.git pcb1-layout
Set-Location -LiteralPath .\pcb1-layout
git rev-parse HEAD
```

为便于复查，记下最后一行的提交号。运行时只需 Python 3.10 或更高版本的标准库。这里用 PowerShell 和 `python` 举例，若本机命令为 `py -3` 或 `python3`，相应替换即可。无需 pip、npm、API 密钥或管理员权限。

## 2. 生成工程和交互图谱

```powershell
python --version
$env:PYTHONIOENCODING = 'utf-8'
$skill = '.dsh/skills/easyeda-lpc3250-pcb1'
$out = 'output/PCB1-rebuild'
python -B "$skill/scripts/pcb1.py" build --out "$out" --stages --atlas
if ($LASTEXITCODE -ne 0) { throw '生成失败，请先查终端中的第一条错误' }
```

程序检查 `assets.sha256`，读取器件坐标、逐脚网表、线段、过孔、约束和铜面数据，生成活动页及独立工程，再从输出文件回读并核验。终端应出现 `"ok":true`。为了防止覆盖，目标目录必须为空或尚不存在。需要再生成一份时可以先执行 `$out = 'output/PCB1-rebuild-2'`，再重跑生成命令。

| 产物 | 怎么使用 |
|---|---|
| `PCB1.epro2` | 带 6 张原理图、项目库和 CPU / PCB1 的可编辑工程。需要编辑时再导入嘉立创EDA专业版 |
| `PCB1.epcb.source` | 按定版格式生成的活动板源，用于逐字节校验 |
| `PCB1.html` | 双击打开即可浏览。滚轮缩放、拖动平移、点击焊盘追线，Esc 复位 |
| `stages/` | 依次查看布局、走线与过孔、铜面定义三个中间阶段。最终板页为上级目录的完整源码 |
| `audit.json` | 源码、归档、封装、网络和几何比对结果 |
| `nets.json` | 130 条具名网络的端点、分层线段数和过孔数，含 46 条存储网的中心线分析 |
| `SHA256SUMS.txt` | 本次输出各文件的摘要，便于复制后核对 |

`--atlas` 和 `--stages` 可以单独省略。只生成基本工程时，后续两条严格校验命令仍然适用。

## 3. 验证复现精度

在同一 PowerShell 窗口继续执行。下列命令分别检查活动板源和工程归档，最后在临时目录做两次重建和故障注入测试。

```powershell
python -B "$skill/scripts/pcb1.py" verify "$out/PCB1.epcb.source" --strict
if ($LASTEXITCODE -ne 0) { throw '活动板源与基准不符' }
python -B "$skill/scripts/pcb1.py" verify "$out/PCB1.epro2" --strict
if ($LASTEXITCODE -ne 0) { throw 'PCB 工程与基准不符' }
python -B "$skill/scripts/selftest.py"
if ($LASTEXITCODE -ne 0) { throw '离线自检失败' }
Get-FileHash -Algorithm SHA256 -LiteralPath "$out/PCB1.epcb.source"
```

定版 `PCB1.epcb.source` 的 SHA-256 应为

```text
aad688928f953ec3ce3a86de3f59539d595e0b923c2ffe22f21ae8d05ac82c0b
```

自检应显示 `"passed": 18`。测试包含移动一条 D6 线段 0.0001 mil、删除 L3 连接、断开时钟、修改钻孔、调换主控角度及破坏铜面缓存等情况。

| 检查项 | 独立生成时的预期值 |
|---|---|
| `active.byte_exact` | `true`，活动板源逐字节匹配 |
| `project.pcb_section_matches`、`project.all_data_matches` | 都为 `true`，工程板页和完整文档数据匹配 |
| `active.delta`、`project.delta` | 都为 `{}`。非空时按图元类型、ID 和字段定位 |
| 机械与装配 | 70 × 45 mm、4 孔、41 件顶层和 20 件底层，13 种在板封装、693 个器件焊盘 |
| 四层走线 | L1 / L2 / L3 / L4 分别为 2415 / 0 / 102 / 3909 段。原生层 ID 依次为 1 / 15 / 16 / 2 |
| 孔与铜 | 395 个过孔、787 个泪滴、16 个禁铺区、5 个填充、5 个铺铜定义 |
| `topology` | 46 条存储网、101 个存储过孔、32 条共享网，11 条经过中间焊盘，21 条有支路 |
| 原生焊盘对 | 6 组 77 对。另有 [78 对诊断表](../.dsh/skills/easyeda-lpc3250-pcb1/references/alternative.csv)，测量端点与原生分组有区别 |

**精确复现的范围**包括定版板源、可编辑图元、网表、原生规则和相应的铜面缓存。工程归档比较去除导出账户字段后的文档内容，历史缩略图不随包发布。ZIP 压缩字节会受打包环境影响，请用上面的板源摘要及工程内容校验判断。

## 4. 用 D6 和 D11 理解复现结果

在 `PCB1.html` 选 D6。U1.T6 通过第一个孔到底层，到第二孔 (1344, 1191.343) mil 后回到顶层。红圈处有三条边相接，分向 U16.11 和 U20.42。U16 一侧约有 207.244 mil 支路，把 U1 到 U16、U16 到 U20 两段相加时会重复计入该支路。切换到 D11，主干经过 U16.47，支路长为 0。图谱显示中心线估算，原生长度见 [77 对实测表](../.dsh/skills/easyeda-lpc3250-pcb1/references/timing.csv)。

```powershell
python -B "$skill/scripts/pcb1.py" show --part U1.T4
python -B "$skill/scripts/pcb1.py" show --net D6
python -B "$skill/scripts/pcb1.py" show --net D11
python -B "$skill/scripts/pcb1.py" show --net NETR23_2 --full
```

使用 `--full` 会同时列出线段 ID、坐标、线宽和泪滴路径。查找全板时可直接读 [61 件定位卡](../.dsh/skills/easyeda-lpc3250-pcb1/references/parts.md)、[296 个球位的出口](../.dsh/skills/easyeda-lpc3250-pcb1/references/escape.csv) 和 [全部网络索引](../.dsh/skills/easyeda-lpc3250-pcb1/references/net-index.csv)。

## 5. 在编程助手里使用

助手可以从仓库根目录读取 `.dsh/skills/easyeda-lpc3250-pcb1/SKILL.md`。如果使用 Codex，也可复制整个技能目录到个人技能目录。下面的安装命令保留已有同名技能。

```powershell
$codexHome = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $HOME '.codex' }
$dest = Join-Path $codexHome 'skills/easyeda-lpc3250-pcb1'
if (Test-Path -LiteralPath $dest) { throw '目标已有同名技能，请先核对版本' }
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dest) | Out-Null
Copy-Item -Recurse -LiteralPath $skill -Destination $dest
```

在能发现该技能的新会话中可直接输入

> 使用 $easyeda-lpc3250-pcb1，在新目录重建 LPC3250 四层 PCB1。生成可编辑工程、阶段源码和交互图谱，执行严格校验，说明 D6 和 D11 的连接差异。不要改动已打开的工程。

## 6. 导入与现场检查

1. 用独立项目名导入 `PCB1.epro2`，打开 CPU 下的 PCB1。初始显示 GND02 时切到顶层。核对 U1 为 −45°、U16 为 90°、U20 为 180°，三者都在顶层。
2. 在副本中核对真实层叠及规则，保存后重开。若只有 6324 段线，优先查 PWR03 层是否持久化，缺失的 102 段应全部是电源和地连接。
3. 重新运行原生严格 DRC，读回六组 77 对。离线报告中的 `native_drc: not_run` 表示这次没有运行客户端检查。重新导出时，客户端生成的时间和版本字段可能改变，查差异先用不带 `--strict` 的 `verify`。
4. 可选的 `readback.py` 只读采集依赖独立的 EasyEDA API Bridge。仓库的 `start-mcp-http.bat` 启动官方 CLI MCP HTTP 服务，协议不同。现场采集及限定原始练习工程的 `--host` 模式详见[目标工程与原生验收](../.dsh/skills/easyeda-lpc3250-pcb1/references/verification.md)。

**硬件边界**　练习网表保留 `U1.T4 → U16.38`，`U1.T3` 悬空。实板使用前须复核 SDRAM 时钟输出和反馈连接。离线复现及 DRC 都无法证明实物能启动。

## 常见问题

| 现象 | 处理 |
|---|---|
| 找不到 `pcb1.py` | 确认当前分支和仓库根目录，检查解压时是否遗漏隐藏的 `.dsh` |
| 提示资源校验失败 | 按报错文件核对同一提交的完整目录，保留 LF 换行和 CSV 的 UTF-8 BOM。不要重算摘要来掩盖差异 |
| 输出目录非空 | 在同一终端给 `$out` 指定新路径，保留已生成的工程 |
| `verify` 返回 1 | 对照 `delta` 里的实际差异。返回 2 时检查路径、资源、参数和输入格式 |
| 为什么只下载一个 SKILL.md 无法生成 | 精确重建使用分解后的坐标、几何、库绑定和电路数据。只有原理图和设计规则，走线解并不唯一 |

本分支提供这块练习板的复现数据。[数据结构说明](../.dsh/skills/easyeda-lpc3250-pcb1/references/format.md) 列出了各表的用途和坐标单位。迁移到不同网表、封装或板框需要独立设计和验证。嘉立创EDA客户端及第三方元件库的使用仍遵循各自许可。
