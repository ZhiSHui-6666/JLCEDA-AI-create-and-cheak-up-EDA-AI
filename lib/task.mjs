// A user-requested review limits later operations. It never authorizes an edit.
const stages=['schematic','placement','routing'];
export function guardStage(scope,stage){
  const limit=scope?.review?.until;
  if(limit&&(!stages.includes(stage)||!stages.includes(limit)||stages.indexOf(stage)>stages.indexOf(limit)))
    throw Error('REVIEW_BOUNDARY 本轮只到'+(limit==='schematic'?'原理图':'布局')+'。继续本阶段检查，展示后按用户反馈推进。');
}
export function stageAction(stage,gate,scope){
  const limit=scope?.review?.until;
  const result={ask:false,stage,until:limit,canStop:false};
  if(gate?.independent?.length&&gate.status!=='OK')return {...result,action:'CONTINUE_INDEPENDENT',
    queue:gate.independent,next:'保留受阻范围，先完成本阶段独立项，再复核失败对象。'};
  if(gate?.independent?.length)return {...result,action:'NEXT_PAGE_OR_MERGE',queue:gate.independent,next:'保留当前页，先完成队列中尚未核对的页。'};
  if(!gate||gate.status!=='OK')return {...result,
    action:gate?.status==='BLOCKED'?'REPAIR_LOCAL':'COLLECT_EVIDENCE',
    next:'核对具体问题，在本阶段补测、局部修复并复验。已保存的写入不重发。'};
  if(gate.scope==='page'||gate.projectCheckPending)
    return {...result,action:'NEXT_PAGE_OR_MERGE',next:'处理同图册剩余页，全部完成后合并逐脚意图，运行 sch-net-verify 并核对整图。'};
  if(limit===stage)return {...result,canStop:gate.verified===true,action:'REVIEW_AFTER_CHECKS',
    next:stage==='schematic'?'整图网表、DRC 和目视复核完成后展示原理图，等用户反馈再进入 PCB。':
      '完成装配、可布通性和整板目视复核后展示布局，等用户反馈再正式布线。'};
  return {...result,action:'CONTINUE_IN_SCOPE',next:'复核本阶段待办和图面，原任务已包含后续工作时直接推进。'};
}
export function errorAction(message){
  if(/REVIEW_BOUNDARY/.test(message))return {action:'RESPECT_REVIEW',ask:false,next:'留在指定阶段，完成检查后展示。'};
  if(/CONFIG_TARGET/.test(message))return {action:'VERIFY_PIN',ask:false,next:'只读核对配置锁定目标与活动身份，保留显式锁定，继续无关工作。'};
  if(/RECOVER|先回读|保存未确认/.test(message))return {action:'READBACK',ask:false,next:'核对已保存对象与现场差异，不重发。'};
  if(/SURVEY|先对同版/.test(message))return {action:'REFRESH_SURVEY',ask:false,next:'核对同一目标的快照和账本，按当前阶段补做 survey。'};
  return {action:'CHECK_INPUT',ask:false,next:'检查参数、目标、输入和输出目录。未确认写入结果时先回读，继续独立工作。'};
}
