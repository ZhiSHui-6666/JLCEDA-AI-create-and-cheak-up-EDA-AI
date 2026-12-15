# 电路模块库（可复用拓扑）

> 每个模块一个 `.topology.json`：nets / parts / connections / nc / rules。
> 复用时先核对真实引脚与封装（相近型号不许盲用）；`evidence` 标注验证级别
> （source-only / offline-verified / live-verified），未现场复现不得标 live-verified。

## 默认电源模块

用户未给出具体电源需求时，按可用输入和负载优先选用下表模块。用户明确的要求和项目已定约束优先。

例如板上已有 5 V、负载只需 3.3 V，热预算允许时只选 ME6217C33M5G。仅在负载需要约 1.2 V 且上电时序匹配时才加 SY8088AAC。输入未知时不假定有 24 V 入口。没有匹配项时按项目条件另选方案。

| 输入 → 输出 | 拓扑与器件 | 布局参考 | 选用前核对 | 状态 |
|---|---|---|---|---|
| 24 V → 约 5 V | [TPS5430QDDARQ1 异步降压](buck-tps5430-q1.topology.json) | 24 V 输入、续流回路、反馈分压 | 续流二极管、输出电容 ESR、保护与保险丝去向 | source-only |
| 5 V → 3.3 V | [ME6217C33M5G 线性稳压](ldo-me6217c33m5g.topology.json) | 输入和输出旁路、使能脚 | 负载峰值、压差、连续耗散与温升 | source-only |
| 3.3 V → VDDK（约 1.2 V） | [SY8088AAC 同步降压](buck-sy8088aac.topology.json) | 右侧输入，左侧电感与输出网络 | 负载核心电压、时序、R56 前的反馈取样点 | source-only |

- 两路 Buck 的输出按图中分压与手册典型基准估算。U40 为 `1.221 × (1 + 10 / 3.24) ≈ 4.99 V`（[TI TPS5430-Q1，表 4-1 和 §5.5](https://www.ti.com/lit/ds/symlink/tps5430-q1.pdf)）。U42 为 `0.6 × (1 + 100 / 100) = 1.2 V`（[Silergy AN_SY8088，第 2 页](https://www.avnet.com/fsp/opasdata/d120001/medias/docus/194/SIY-SY8088AAC-Datasheet.pdf#page=2)）。U24 选 [ME6217C 的 SOT23-5 脚序](https://xonstorage.z8.web.core.windows.net/pdf/microone_me6217c33m5g_Lcs01_link.pdf#page=2)。
- 按负载逐级核算电流、纹波、热余量与器件耐压。若串接，核实 FUSE2 后端与下级的实际连接，分别评估 U41、U6 的保护位置。截图没有给出完整电源树或可持续输出电流。
- 拓扑保留原图位号，图中未标号的两端器件用逻辑端点表示。复用时按项目重编号、映射网名，按实库核脚号、极性和封装，回读逐脚网表。
- 本机如有 `power/` 下的原始截图，可用于核对。公开包只含结构化拓扑。PCB 截图仅参考相对摆位和回流。五脚器件局部图未标型号，与 LDO 的对应关系待核。线宽、孔径和层叠按当前工程确定。

## 其他模块

| 模块 | 文件 | 状态 |
|---|---|---|
| USB-C 供电入口 | usbc-power-receptacle.topology.json | live-verified |
| 5V→3.3V LDO（RT9013-33GB） | ldo-3v3-module.topology.json | live-verified |
| 用户按键（上拉+消抖） | button-gpio-debounce.topology.json | live-verified |
| GPIO LED 指示 | led-indicator-current-limit.topology.json | live-verified |
| ESP32-S3-WROOM-1 最小系统 | esp32s3-wroom1-minimal.topology.json | live-verified |
| ESP32 串口自动下载 | esp32-usb-uart-autodownload.topology.json | source-only |
| 同步降压 5V | buck-5v-sync.topology.json | source-only |
| 裸 MCU 晶振 | crystal-oscillator-bare-mcu.topology.json | source-only |
| I2C 上拉 | i2c-pullup.topology.json | source-only |
| 蜂鸣器驱动 | buzzer-npn-driver.topology.json | source-only |
| RGB LED 三路 | rgb-led-3channel.topology.json | source-only |
| 旋转编码器 EC11 | rotary-encoder-ec11.topology.json | source-only |
| ADC 输入滤波+钳位 | adc-input-filter-tvs.topology.json | source-only |
| USB ESD 防护 | usb-esd-protection.topology.json | source-only |
| 电源指示 LED | power-indicator-led.topology.json | source-only |

**共 18 个模块（5 live-verified + 13 source-only）**。
source-only 模块在真实项目复现通过并 save→reload→readback 后升级为 live-verified。
