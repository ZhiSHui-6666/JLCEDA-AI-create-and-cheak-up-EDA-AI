---
name: pcb-placement
description: PCB 功能分区、局部试排、元件旋转、碰撞与越界检查，布局回读确认后交给布线。
---

# PCB 布局

1. 先看[层数决策](../../../docs/pcb-tools.md#先确定层数与布线范围)，无层数要求的新设计先用双层试排。从[执行步骤](../eda-execution/SKILL.md)取得当前快照和项目约束。先用 `node tools/pcb-plan.mjs stack 层数决策.json --snapshot 现场.json --partial` 核对层数与启用层 ID。原板读数矛盾时保留冲突记录，不推定原层数。固定板框、孔、禁布区、接口、锁定器件及插拔包络。老板标出不可移动区和受影响的线、孔、泪滴与丝印。
2. 以主控、电源和接口为锚点，按有效引脚连接分组。共享电源地不单独作为分组依据。先留 BGA 扇出、关键总线、参考面和回流通道，再摆晶振与去耦、反馈与外围。按需读[布局案例](../pcb-layout-patterns/SKILL.md)。
3. 每次只处理一个局部。在项目内按 [试排输入](../../../examples/pcb-place.json) 填真实外廓、层、允许角度、候选中心、障碍及关键焊盘偏移。运行 `node tools/pcb-plan.mjs place <输入.json>`。从合法项中比较焊盘距离、交叉、同组对齐和可布性，检查高度与实物包络。输入约定见[工具说明](../../../docs/pcb-tools.md)。
4. BLOCKED 时查冲突方向、旋转或扩大候选区。无合法项时回到分区，不削减净空。局部挤在接口侧而相邻区域留空时，先排除禁布、绝缘及安装需求，再把可动支路向可用区域展开，比较主链长度、交叉、回流、丝印和通道。不得为解决局部拥挤直接增加铜层。按官方 API 落位并逐批回读真实焊盘。手动确认旋转、背面镜像、接口朝向和封装无重叠。
5. 确认前按功能填入 quality.modules 及关键脚对。没有脚距上限时用 measureOnly 记录实测，禁止虚构上限。采集 `--assembly` 快照并按[装配复核](../../../docs/pcb-quality.md)执行 `pcb-quality.mjs --partial`。检查 contacts、close、maskPairs 和 inkPairs。先移开相撞器件，再考虑压缩空白。比较候选的 longestLinks、朝向、回流与通道，核查 bands 中的间隔是否用于接口、禁布、散热或隔离。reviewCompactness 为 true 时列出待审脚对和保留理由。不得用焊盘包围框代替模型，也不要仅按全板占用率压缩。
6. 完成整板和关键局部的两轮回读、保存重开、展示及用户确认。确认记录随项目保存，之后才能进入 [pcb-routing](../pcb-routing/SKILL.md)。
