# 立创库选型与 3D 装配复验

## 选型和换料

1. 先按完整型号、功能、电气、额定值、温度、封装、引脚、焊盘、钢网和采购要求筛选。模型齐全不构成电气等效依据。使用当前绑定会话，只读查询立创料号或型号。
2. `candidates` 中的立创料要有封装、完整型号、C 编号、模型绑定和可查的库元数据。模型去重查询，以库和模型编号为键。检查 `review` 里的指定料及缺项原因。缩略图、模型标题、封装图、单独的 libraryUuid 都不能证明存在模型。
3. 将实际选型写入按位号的[选型表](schematic-flow.md#选型快照)。冻结前复用同轮查询结果，多个关键词可重复指定 `--catalog`。旧记录缺查询证据、查不到该料或出现冲突时用 `--library` 精确回查。传给后续原理图门禁和网表同步的是带 modelEvidence 的新表。更换料号、型号、器件或封装后重新预检。
4. 只对有授权的未锁定等效件试换一件。先核对完整规格、引脚、极性、焊盘与封装孔，再复验原理图、网表和装配后扩展同组。不能为凑齐模型删除供应商编号、换成相似型号、移动走线或替用户改指定料。

以下命令将路径换成本轮目录，输出文件使用新名称。两条预检命令择一，查库重试时使用新输出名。

```powershell
node tools/parts-search.mjs "器件型号" --out Projects/demo/search.json
node tools/pcb-preflight.mjs --parts Projects/demo/parts.json --catalog Projects/demo/search.json --out Projects/demo/checked.json
node tools/pcb-preflight.mjs --parts Projects/demo/parts.json --library --out Projects/demo/rechecked.json
```

## 自主处理

- 新设计的普通料按约束自行选择。多个候选全部满足要求时按已验证的封装、装配、采购与用户偏好择优，先复验一件。已有设计换料按[等效件核验](continuous.md)办理。初选无需等待唯一料号。
- 普通料确认缺绑定后，预检和同步会输出 recovery。在线按完整型号和原关键词查询，离线复用本次搜索结果。每种查询在批内去重。可在选型表写入 modelSearch 记录原检索词。VERIFY_SAMPLE 给出下一件 sample 与备选。优先同型号及同封装。其他只作为查手册的线索，不能按搜索排名直接换料。
- 核实失败后在该位号的 modelHistory 追加实际记录，例如 `[{"supplierId":"C123","reason":"钢网开窗不匹配"}]`。沿用记录再试下一件，不要循环拿同一失败候选试验。复验通过才更新已核选型表。若查询失败，MODEL_PENDING 保留原选并继续独立工作。
- REPAIR_BINDING 先查实际规格与可用的真实模型。VERIFY_ASSEMBLY 先核实原点、朝向、导出范围和型号。指定料、锁定件及只读源图保留。找不到替代时补证或核实是否为唯一料。仅当剩余方案确实要改变用户固定要求或超出授权时，合并说明取舍。常规技术失败不作为要求用户选料的理由。

## 结果和恢复

| 状态 | 处理 |
| --- | --- |
| NO_BINDING | 确认库记录没有模型编号。普通候选先查同规格的其他料，限定在本位号。 |
| CONFLICT | 查库号、完整料号、器件、封装和模型字段冲突。先纠正身份，指定料也要核清。 |
| UNKNOWN / LINKED / LOOKUP_PENDING | 缺证据、仅有编号或查库暂不可用。用同轮回执或精确料号补查，继续其他工作。 |
| VERIFY_IMPORT | 工程库重新编号，来源仅按同库、C 编号、完整型号对应。首件核对实际封装和模型，不能批量认定一致。 |
| KEEP_PENDING | 保留有依据的指定料、唯一料或无实体项。记录装配缺测，补真实模型或实物依据。 |
| READY | 本次输入的预检项通过。未传实排快照时几何仍为 UNTESTED。 |

仅有真实依据时，选型表相应位号可加 `modelPolicy`，例如 `{"mode":"specified","source":"用户给定 BOM 第 3 行","reason":"指定此完整料号"}`。其余模式为 `unique`、`no-body`。这只解释保留原因，不能消除装配缺项。自制件沿用 supplierId 为 null 并注明 reason 的规则。工程重映射时，可用 `sourceDevice` 记录原库的 uuid、libraryUuid、footprintUuid 和可追溯的 evidence。不要凭外观填映射。

## 同步与实排

`pcb-sync --parts` 仅复核新增位号，已有同步回执优先恢复。未预检的立创料自动按料号查询。普通料确认缺绑定或身份冲突时返回 MODEL_REVIEW，保留原板和其余选型，修正后再提交同一批网表。查库暂不可用时标 modelPending，不因网络异常强迫换料。只读旧工程无选型表时，保留未核项。

导入后先看 placed。只有库号为 PLACED_NO_MODEL，绑定变化为 PLACED_MODEL_CHANGED，接口异常为 PLACED_LOOKUP_PENDING。旧客户端和旧快照可能没有这个字段。网表一致时保留回执，不通过重复导入修复模型。

首件落板后及换料后，用本版 `--assembly` 快照执行 `node tools/pcb-preflight.mjs --parts Projects/demo/checked.json --snapshot Projects/demo/assembly.json`，再按 [PCB 检查](../.dsh/skills/check-pcb/SKILL.md)执行完整装配验收。缺少真实几何、模型错位、尺寸朝向不符、实际碰撞分别修复。补模型后重新导出并核对对应位号、配准和间距。保留其他独立组的工作，不能把待核项记成碰撞通过。

接口参考为嘉立创官方的[器件搜索字段](https://prodocs.lceda.cn/cn/api/reference/pro-api.ilib_devicesearchitem.html)和[模型元数据查询](https://prodocs.lceda.cn/cn/api/reference/pro-api.lib_3dmodel.get.html)。
