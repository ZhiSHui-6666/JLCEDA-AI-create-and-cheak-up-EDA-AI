// Only module-level summaries are shareable. Never export session-specific board data.
import {readFileSync} from 'node:fs';
export const outcomes=JSON.parse(readFileSync(new URL('../.dsh/knowledge/routing/cases.json',import.meta.url),'utf8'));
export const patterns=[
  ['ENDPOINT_MISSING','球阵端点','先按同网与实际焊盘中心核对飞线端点，检查剩余未识别项。','对照端点总数，保持物理净距不变。'],
  ['BGA_EXIT','球阵出口','分开核对固定禁孔、圆形开窗、铜环和局部过孔空间。','无可用中心时检查同层出口、邻近走廊和局部摆位。'],
  ['PAIR_REQUIRED','同步接口','恢复原始正负脚、完整负载和成对预算。','单端主干不能作为差分试算凭据。'],
  ['PAIR_ENTRY','差分时钟','检查焊盘间距与首末段可用引出预算。','保留主干部位与整段最小间距检查。'],
  ['PAIR_GAP','差分通道','优先双通道同步试算，其次反向领线，仍失败则复核局部几何。','双极及各接收端同时通过后再提取。'],
  ['BYTE_SPREAD','数据总线','对照整组实际路径与最远支路，调整扇出和走廊顺序。','保持选通对独立成对验收。'],
  ['PLAN_REQUIRED','多层续布','保留原有铜线和孔，补齐叠层用途、引用层及未连网络的分组。','查旧铜与新角色冲突。'],
  ['LAYER_CONFLICT','多层电源','按回读重新核对平面实际网络、启用层和叠层用途。','不能把电源层计入信号容量。'],
  ['CONGESTION','主干冲突','保留非冲突路径，仅撤回相同优先级的占道候选进行局部再布。','冲突未消除就回退到上一组成功候选。'],
  ['SEARCH_LIMIT','局部搜索','核查失败网、资源余量和入口位置。','改变真实通道或摆位后在原账本继续。'],
  ['READBACK','逐支路提交','复用同版证据，比较增量签名与保存后全量快照。','缺测先查现场和差异，避免重复提交。']
].map(([code,module,action,check])=>({code,module,action,check}));
export function cases(query=''){
  const part=String(query).toUpperCase();
  return [...outcomes,...patterns].filter(t=>Object.values(t).some(s=>s.toUpperCase().includes(part)));
}
export function recordDecision(state,row){
  const log=state.decisions??=[];
  log.push({...row,seq:(log.at(-1)?.seq??0)+1});
  if(log.length>100)log.shift();
}
