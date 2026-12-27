// Advice is not an editor permission. Never infer user approval from project data.
import {stageAction} from './task.mjs';
import {workspace} from './workspace.mjs';
import {reviewQuality} from './pcb-quality.mjs';
import {decideStack} from './pcb-stack.mjs';
import {planReview} from './copper-plan.mjs';

export function componentAction(e={}){
  const same=['spec','pins','polarity','pads','dimensions','assembly','nets'];
  if(e.locked===true||e.specChange===true||e.fixedPart===true||e.destructive===true)
    return {action:'KEEP_ORIGINAL',ask:'IF_REQUIRED',next:'保留原件。仅在确需改指定料、规格或已锁定成果时合并说明取舍。'};
  if(e.inScope!==true||e.uniqueMatch!==true||!same.every(k=>e[k]===true))
    return {action:'VERIFY_LOCAL',ask:false,next:'按位号核库、封装、逐脚网表与装配，先查可行等效件及独立工作。'};
  if(e.sourceReadOnly===true&&e.needsSource===true)
    return {action:'KEEP_SOURCE',ask:'IF_REQUIRED',next:'保持源图只读，准备对照差异。只有必须修改源图才补问范围。'};
  return {action:'REPAIR_SAMPLE',ask:false,next:'留恢复点，先修一件并验逐脚网络、布线、BOM 与 DRC。通过再处理同类。'};
}

export function placementChecks(b,s,plan){
  const steps={stack:()=>decideStack(s,b,{partial:true}),placement:()=>reviewQuality(b,s,true),
    copper:()=>planReview(b,s)};
  const checks={},findings=[];
  for(const [key,run] of Object.entries(steps)){
    try{
      const r=run();
      const issues=r.blockingIssues??r.issues??[];
      checks[key]=r.status??(issues.length?'BLOCKED':r.missing?.length?'INCOMPLETE':'OK');
      for(const v of [...issues,...(r.missing??[])].slice(0,3))findings.push({key,detail:typeof v==='string'?v:v.code??v.message});
    }catch(e){checks[key]='INCOMPLETE';findings.push({key,detail:e.message})}
  }
  if(plan)checks.routing=plan.ready?.status??'INCOMPLETE';
  const status=Object.values(checks).includes('BLOCKED')?'BLOCKED':
    Object.values(checks).every(x=>x==='OK')?'OK':'INCOMPLETE';
  return {stage:'placement',status,checks,findings,scope:'仅本次试排，不替代阶段确认、现场验收或提交预检'};
}
export function routeAction(plan,gate,scope=workspace.status()){
  const independent=plan.ready?.independent??[];
  const common={ask:false,independent:independent.slice(0,5)};
  if(plan.status==='RECOVER')return {...common,action:'READBACK',next:'先核回执与现场，保留原计划，不重发。'};
  if(plan.status==='READY-FOR-REVIEW'&&gate?.status==='OK'&&scope?.review)
    return scope.review.until==='placement'?stageAction('placement',gate,scope):
      {...common,action:'RESPECT_REVIEW',next:'当前停点为原理图，离线试算不改变范围。'};
  if(plan.status==='READY-FOR-REVIEW'&&gate?.status==='OK')
    return {...common,action:'RECORD_CHECK',next:'复核现场。本轮已含布线且未要求先看时，记录任务范围和技术证据，执行 confirm 与 survey。'};
  if(plan.status==='READY-FOR-REVIEW')return {...common,action:'FIX_CHECK',next:'按 gate 补采缺测或局部修正，复跑受影响检查。'};
  const why=plan.joint?.failures?.[0]?.blocked??plan.issues?.[0]??plan.reason??plan.probes?.find(p=>p.reason)?.reason??plan.ready?.pending?.[0];
  if(plan.joint?.coverage)common.coverage=plan.joint.coverage;
  if(plan.joint?.untried?.length)common.untried=plan.joint.untried;
  if(!independent.length&&plan.joint?.untried?.length)
    return {...common,why,action:'CHECK_GROUP_BUDGET',next:'检查未试组的保留额度和本地障碍，保持原账本。未试不能判为无路。'};
  if(!independent.length&&plan.joint?.failures?.some(x=>x.check?.cause))
    return {...common,why,action:'CHECK_PAIR_RUNS',next:'逐负载比较 P/N 层序、零长度段、出口和过孔。不可据此断言芯片方向错误。'};
  if(!independent.length&&plan.copper&&plan.copper.status!=='OK'&&plan.ready?.status==='OK')
    return {...common,action:'FIX_CHECK',why:plan.copper.issues?.[0]??plan.copper.missing?.[0],next:'保留成功路径，补齐铜区规划及回流证据后复核。'};
  if(!independent.length&&plan.issues?.length)return {...common,action:'FIX_CHECK',why,next:'按 issues 核对组定义、实际层序或几何资料，补齐后复算。'};
  return {...common,action:independent.length?'CONTINUE_INDEPENDENT':'REPLAN_LOCAL',why,
    next:'冻结受影响支路。优先试算独立网，按首个冲突调整出口、走廊或局部位置。输入未变复用账本。仅确需改变已定要求时提交选择。'};
}

// A failed check after a save must never cause the write to be replayed.
export async function savedGate(stage,run,expected){
  try{
    const r=await run();
    if(!expected?.projectId||!expected.documentId||!expected.kind||
       ['projectId','documentId','kind'].some(k=>r.target?.[k]!==expected[k]))
      throw Error('门禁回读目标变化，先核对已保存对象');
    const blockers=r.blockers??[],missing=r.missing??[];
    const pass=stage==='schematic'?'SCHEMATIC-AUTO-PASS':'PCB-AUTO-PASS';
    const local=stage==='schematic'&&r.verdict==='SCHEMATIC-PAGE-PASS';
    const status=blockers.length||r.verdict==='FAIL'?'BLOCKED':missing.length||!local&&r.verdict!==pass?'INCOMPLETE':'OK';
    const action=stageAction(stage,{status,independent:r.queue?.independent,scope:local?'page':stage},workspace.status());
    return {stage,status,verdict:r.verdict,scope:local?'page':stage,projectCheckPending:local||undefined,saved:true,blockers:blockers.slice(0,8),missing:missing.slice(0,8),
      pending:(r.pending??[]).slice(0,5),followUp:action,next:action.next};
  }catch(e){
    return {stage,status:'INCOMPLETE',saved:true,followUp:{action:'READBACK',ask:false},missing:[e.message],next:'核实目标并补跑只读检查，勿重发写入。'};
  }
}
