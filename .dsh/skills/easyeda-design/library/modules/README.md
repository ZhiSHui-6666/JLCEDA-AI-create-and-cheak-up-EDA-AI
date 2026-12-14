# 电路模块库（可复用拓扑）

> 每个模块一个 `.topology.json`：nets / parts / connections / nc / rules。
> 复用时先核对真实引脚与封装（相近型号不许盲用）；`evidence` 标注验证级别
> （source-only / offline-verified / live-verified），未现场复现不得标 live-verified。

| 模块 | 文件 | 状态 |
|---|---|---|
| USB-C 供电入口 | usbc-power-receptacle.topology.json | live-verified |
| 5V→3.3V LDO | ldo-3v3-module.topology.json | live-verified |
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

**共 15 个模块（5 live-verified + 10 source-only）**。
source-only 模块在真实项目复现通过并 save→reload→readback 后升级为 live-verified。
