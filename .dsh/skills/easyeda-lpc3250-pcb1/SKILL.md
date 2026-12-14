---
name: easyeda-lpc3250-pcb1
description: 在没有参考板、没有嘉立创EDA工程或只有原始练习工程时，按固定坐标和实际网表复现 LPC3250 + HY57V561620CLT + SST36VF1601 的 70 × 45 mm 四层菊花链 PCB1。用于精确重绘、逐网追线、扇出与等长讲解、生成可编辑 epro2、核对重开差异。仅适配这块 CPU 核心板及同版练习工程。
---

# LPC3250 四层存储核心板 PCB1

## 先辨认用户要的结果

默认复现已经保存并重新打开过的 CPU / PCB1。三颗主器件都在顶层，U1 为 −45°、U16 为 90°、U20 为 180°。板上有 61 个元件、693 个器件焊盘、4 个独立安装孔和 6 组 77 对约束。基准版本含 21 个有支路的共享网络。不要把前期 78 对目标、旧版走法或全部串接的理想拓扑套到这个版本。

精确重绘依靠随技能保存的数值约束和路径。只要整个技能目录完整，断网、没有旧工程和图片都能生成。禁止临时寻找样板、读取历史工作目录补数据、按截图描线或调用自动布局布线。只复制本文件会丢失坐标与生成能力。用户另有网表、改脚或要求优化时，保留基准，单独输出变体并说清哪些指标改变。

## 默认动作

1. 以本文件目录为技能根目录。选一个新的输出目录，放在用户工作区内，位于技能目录外。Python 3.10 及以上，标准库即可。下面的 PowerShell 命令从仓库根目录运行。如果使用独立安装的技能，可将 $skill 设为其实际目录。无需启动桌面软件或服务。
2. 运行生成，读回 `audit.json`，复查两种格式。在任务中实际交付工程和报告，不能只复述步骤。输出目录已存在且非空时保留其内容，选择另一个目录继续。

```powershell
$env:PYTHONIOENCODING = 'utf-8'
$skill = Join-Path (Get-Location) '.dsh\skills\easyeda-lpc3250-pcb1'
if (-not (Test-Path -LiteralPath "$skill\scripts\pcb1.py")) {
    $skill = Join-Path $HOME '.codex\skills\easyeda-lpc3250-pcb1'
}
$out = Join-Path (Get-Location) 'output\PCB1-rebuild'
python -B "$skill\scripts\pcb1.py" build --out "$out" --stages --atlas
python -B "$skill\scripts\pcb1.py" verify "$out\PCB1.epcb.source" --strict
python -B "$skill\scripts\pcb1.py" verify "$out\PCB1.epro2" --strict
```

3. `PCB1.epro2` 是含六张原理图、器件库、封装库和一个 PCB 的独立工程。它没有原用户头像、账号信息和历史缩略图。活动板源 `PCB1.epcb.source` 用于图元验收或有明确授权的 API 操作。三个阶段的中间源码只供定位差异。完整检查读 `audit.json`，逐网结果读 `nets.json`，查看与定位打开 `PCB1.html`。
4. 确认 `active.byte_exact`、`project.pcb_section_matches`、独立生成时的 `project.all_data_matches` 和两端 `ok` 为真，两处 `delta` 为空。确认 6 页匹配、13 种在板封装、693 个焊盘与原点变换、6,426 段走线、395 个过孔、787 个泪滴。检查 46 条存储网络、101 个存储过孔、32 个共享网及分支分类。输出中的 `native_drc=not_run` 表示只完成离线验收。
5. 若要求使用已有工程，先读 [目标工程与原生验收](references/verification.md)。只在明确指定的目标上操作。优先生成副本，原理图、库关联、其他板页都要保留。导入新工程、向当前工程写入、在线重开验证是不同动作。可选的 [readback.py](scripts/readback.py) 通过单独的 EasyEDA API Bridge 只读采集。仓库的 CLI MCP HTTP 服务使用另一种协议，不能直接替代该 Bridge。
6. 交付时说明离线精确度、是否对本次生成物做过原生重开和 DRC、有没有硬件验证。保留 U1.T4 → U16.38 和悬空的 T3，标出时钟风险。几何一致不证明 SDRAM 能启动。

## 按需查阅

| 任务 | 读取与操作 |
|---|---|
| 手工重画板框、排针、主控和全部外围 | [坐标、面别与装配顺序](references/placement.md)，[61 件定位卡](references/parts.md)，[完整坐标表](assets/placement.csv) |
| 查询某个焊盘、BGA 出口、过孔或某一线段 | [扇出与走线操作](references/routing.md)，[296 个球位](references/escape.csv)，[全部网络索引](references/net-index.csv) |
| 分析两条不同接法、六组与全程长度 | [拓扑与等长](references/timing.md)，[32 个接点](references/taps.csv)，[77 对实测](references/timing.csv)，[78 对诊断](references/alternative.csv) |
| 查叠层、开关电源、反馈、铺铜和收尾 | [四层与供电回路](references/power.md)，[原生层管理参数](assets/layer-manager.json) |
| 修改生成器、检查源格式、故障定位 | [数据结构和生成次序](references/format.md)，[验收与故障排除](references/verification.md) |

按下面的命令回答局部问题。位号后接点号和引脚名，网名按工程大小写。查询不中断当前设计。

```powershell
python -B "$skill\scripts\pcb1.py" show --part U1.T4
python -B "$skill\scripts\pcb1.py" show --part U16
python -B "$skill\scripts\pcb1.py" show --net D6 --full
python -B "$skill\scripts\pcb1.py" show --net NETR23_2 --full
```

`show --net` 同列实际焊盘、换层点、原生端点与长度、分层线段和存储网的中心线图。加 `--full` 获取精确线段、ID、泪滴轮廓与引用。图谱用于观察，计量及还原使用原始表。
