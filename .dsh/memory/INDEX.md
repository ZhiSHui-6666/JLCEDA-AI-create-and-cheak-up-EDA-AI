# 经验与偏好

可直接离线检索。按[设计流程](../../docs/release-2.7.md#开始设计)核实当前模块和证据。新增资料经授权后建库。

[内置经验](entries.json)提供短提示。项目决策和现场状态留在项目内。先执行明确用户要求，核对项目手册与工程约束，再筛选兼容经验。偏好只在相应条件成立时使用。

```powershell
node tools/memory.mjs search --stage schematic --tags 版式
node tools/memory.mjs search --stage placement --tags 晶振
node tools/memory.mjs search --stage routing --tags 重线,过孔 --limit 3
node tools/memory.mjs search --pending
```

阶段为 design、schematic、placement、routing、pour、execution、review。原理图布局与纠正经验归入 schematic。按当前阶段和关键词加载少量记录。待核和弃用条目不进入常规检索。

## 形成经验

在用户纠正、重复失败定位或有证据的修复完成后，先检查重复项。只写可复用的触发条件、处理办法和证据定位。用户临时选择、项目名称、私有 ID 和坐标留在项目。新增归纳经验不要自称用户偏好。

```json
{
  "stage": "routing",
  "tags": ["飞线", "回读"],
  "when": "编辑器超时且不能确定线段是否落地",
  "action": "先复核目标文档和线段端点，确认缺失范围再决定是否补写",
  "source": "项目内可核对的前后差异或手册章节"
}
```

`node tools/memory.mjs add <经验.json>` 写本机 `local/entries.json`。按阶段、条件和动作去重，强制 pending。用 `node tools/memory.mjs review <ID> <等级> "<复核依据>"` 登记复核，不可用模型自评替代证据。source-only 需来源，offline-verified 需离线复现，live-verified 需项目记录中可追溯的真实独立回读。失效项用 deprecated 保留历史。要把本地经验移入共享库，先脱敏并复核适用范围。
