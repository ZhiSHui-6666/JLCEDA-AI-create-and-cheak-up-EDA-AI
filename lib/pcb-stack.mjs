// Offline decision record. A layer choice is not a command to change an existing PCB.
import {inspectLayers} from './pcb-layers.mjs';
const count=n=>Number.isInteger(n)&&n>=2&&n<=32&&n%2===0;
const text=s=>typeof s==='string'&&!!s.trim();
export function decideStack(record,board,options={}){
  if(!record||typeof record!=='object'||Array.isArray(record))throw Error('缺少 PCB 层数决策');
  const {scope,existingLayers,requestedLayers,method='local',evidence,trial}=record;
  const issues=[],missing=[];
  if(!['new','existing'].includes(scope))missing.push('scope 填 new 或 existing');
  if(scope==='existing'&&!count(existingLayers))missing.push('先回读原板铜层数 existingLayers');
  if(scope==='new'&&existingLayers!=null)issues.push('新板不从模板继承 existingLayers');
  if(requestedLayers!=null&&(!count(requestedLayers)||!text(record.requestSource)))missing.push('用户指定层数须给出层数与要求来源');
  if(!['local','manual','board-auto'].includes(method))issues.push('未知布线方式');
  if(method==='board-auto'){
    const a=record.autoAuthorization;
    if(a?.approved!==true||!text(a.source)||!text(a.projectId)||!text(a.documentId)||!text(a.scope)||
        !Array.isArray(a.layers)||!a.layers.length||a.layers.some(id=>!Number.isInteger(id)))
      issues.push('整板自动布线默认禁止，缺少本次用户授权、目标、范围及限定层');
    else if(board&&(board.target?.projectId!==a.projectId||board.target?.documentId!==a.documentId))
      issues.push('整板自动布线授权与目标工程或文档不符');
  }
  const baseline=requestedLayers??(scope==='existing'?existingLayers:2);
  const layers=record.layers??baseline;
  if(!count(layers))missing.push('目标铜层数缺测');
  if(requestedLayers!=null&&layers!==requestedLayers)issues.push('目标层数与用户指定不符');
  if(scope==='existing'&&layers!==existingLayers&&!text(record.changeAuthorization))
    issues.push('变更已有叠层需要确认范围和依据');
  if(scope==='new'&&requestedLayers==null&&layers!==2){
    if(!text(trial?.constraint)||!text(trial?.evidence)||!text(trial?.alternative)||!text(trial?.benefit))
      issues.push('偏离双层基线须记录具体限制、双层验证依据、已评估替代方案及目标层叠收益');
  }
  if(!text(evidence))missing.push('核对板框、引脚逃线、关键回路与参考路径，留下叠层选择依据');
  let report={};
  if(board!==undefined){
    // Compatibility with the old physical-only argument: keep its evidence,
    // but never treat it as a complete editor readback.
    const snapshot=Array.isArray(board?.layers)&&!board.stack?{stack:board}:board;
    report=inspectLayers(snapshot,{...record,layers},options);
    if(snapshot?.target?.kind!=='pcb'||!text(snapshot?.target?.projectId)||!text(snapshot?.target?.documentId))
      missing.push('缺少 PCB 目标工程或文档身份');
    issues.push(...report.issues);
    missing.push(...report.missing);
    if(method==='board-auto'&&Array.isArray(record.autoAuthorization?.layers)&&
        record.autoAuthorization.layers.some(id=>!report.active.includes(id)||
          !snapshot?.layerList?.some(l=>l.id===id&&l.type==='SIGNAL')))
      issues.push('授权层不是启用的信号层');
  }
  const measured=report.counts?.editor??null;
  return {...report,status:issues.length?'BLOCKED':missing.length?'INCOMPLETE':'OK',
    mode:board===undefined?'decision-only':options.partial?'preflight':'readback',
    baseline,layers,measured,method,issues,missing};
}
