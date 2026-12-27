#!/usr/bin/env node
import {parseArgs} from 'node:util';
import {runMain,connect} from '../lib/eda.mjs';
import {readFileSync,writeFileSync,workspace} from '../lib/workspace.mjs';
import {configureStack} from '../lib/stack-control.mjs';
import {registerGoal,currentGoal} from '../lib/stack-goal.mjs';
import {pageInventory,pageDelta,sheetContent,systemReview,pageLinks,projectProfile} from '../lib/design-audit.mjs';
import {mergeIntents,readIntent} from './sch-net-verify.mjs';
import {comparePlacements} from '../lib/placement-review.mjs';
import {diagnosticDemand} from '../lib/pcb-strategy.mjs';
import {routeReadiness} from '../lib/pcb-session.mjs';
import {placementChecks} from '../lib/autonomy.mjs';
import {trialLabels} from '../lib/label-repair.mjs';
import {guardStage,stageAction} from '../lib/task.mjs';
import {runEngine} from '../lib/router-engine.mjs';
const read=p=>JSON.parse(readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const usage='design.mjs goal [原始目标.json] | stack 设置.json [--apply] | system 意图1.json ... | page 现场.json 方案1.json ... | labels 现场.json 方案.json | diff 前.json 后.json [--only-ids id,id] | compare 决策.json 板1.json ... | checkpoint 决策.json 快照.json --state 账本.json [--visual 复核.json]';
export function checkpoint(b,s,state,scope,visual){
  guardStage(scope,'placement');
  const t=scope?.target;
  if(!t||t.kind!=='pcb'||t.documentId!==b.target.documentId||t.projectId!==b.target.projectId||b.sessionId!==t.sessionId)
    throw Error('SCOPE-BLOCKED 仅验收当前会话同板快照');
  const ready=routeReadiness(state,b,s,{baseline:true});
  const gate=placementChecks(b,s,{ready});
  let demand,analysis;
  if(ready.status!=='OK'){
    try{demand=diagnosticDemand(b,s)}catch(e){demand={missing:e.message}}
    if(demand.stack==='OK'){
      try{const r=runEngine({mode:'analyze',board:b,stack:s});
        analysis={status:r.status,issues:r.issues,warnings:r.warnings};
      }catch(e){analysis={missing:e.message}}
    }
  }
  const layout=comparePlacements([b],s).reports[0];
  const verified=gate.status==='OK'&&visual?.placementKey===layout.dimensionKey&&visual?.passed===true&&
    typeof visual.source==='string'&&!!visual.source.trim()&&visual?.assemblyDigest===b.assembly?.digest&&!!b.assembly?.digest;
  const tasks=[];
  if(!verified&&gate.status==='OK')tasks.push('对照当前版导出，补整板目视复核记录');
  if(gate.checks.stack!=='OK')tasks.push('回读层属性，离线比较布局');
  if(layout.missing.length)tasks.push('先修关键脚、端接与去耦，保留独立区');
  if(gate.checks.placement!=='OK')tasks.push('核对当前封装、丝印和装配');
  if(ready.status!=='OK'&&gate.checks.stack==='OK')tasks.push('按本版 plan、solve、ready 的未完成组继续');
  const followUp=stageAction('placement',{...gate,verified,independent:tasks},scope);
  return {status:verified?'OK':gate.status==='OK'?'INCOMPLETE':gate.status,gate,ready,analysis,
    diagnostic:demand&&{layers:demand.layers,groups:demand.assignments?.length,missing:demand.missing},
    placementKey:layout.dimensionKey,assemblyDigest:b.assembly?.digest,followUp};
}
runMain(import.meta.url,async()=>{
  const {positionals:[mode,...files],values:v}=parseArgs({allowPositionals:true,options:{
    apply:{type:'boolean'},'only-ids':{type:'string'},state:{type:'string'},visual:{type:'string'},out:{type:'string'}}});
  if(v.apply&&mode!=='stack')throw Error(usage);
  const [file,...others]=files;
  let result;
  if(mode==='goal')result=file?await registerGoal(workspace,read(file)):currentGoal()??{status:'NOT_SET'};
  else if(mode==='stack'&&file)result=await configureStack(await connect(),workspace,read(file),v.apply);
  else if(mode==='system'&&file){
    const pages=files.map(readIntent);
    result={...systemReview(mergeIntents(pages),projectProfile()),crossPage:pageLinks(pages)};
  }else if(mode==='labels'&&files.length===2){
    const cfg=read(files[1]);
    result=trialLabels(read(file),cfg.plan??cfg);
  }else if(mode==='diff'&&files.length===2){
    result=pageDelta(...files.map(p=>pageInventory(read(p))),(v['only-ids']??'').split(','));
  }else if(mode==='page'&&others.length){
    const sheet=read(file);
    const candidates=others.map(path=>{
      const p=read(path),plan=p.plan??p;
      return {path,...sheetContent(null,plan)};
    });
    result={status:'DIAGNOSTIC_ONLY',current:sheetContent(sheet,read(others[0]).plan??read(others[0])),
      candidates:candidates.sort((a,b)=>b.score-a.score)};
  }else if(mode==='compare'&&others.length){
    const s=read(file),boards=others.map(read);
    result=comparePlacements(boards,s);
    result.demands=boards.map(b=>{
      try{const r=diagnosticDemand(b,s);return {...r,groups:r.assignments?.length,rank:undefined}}
      catch(e){return {status:'INCOMPLETE',missing:e.message}}
    });
  }else if(mode==='checkpoint'&&files.length===2&&v.state){
    result=checkpoint(read(others[0]),read(file),read(v.state),workspace.status(),v.visual?read(v.visual):null);
  }else throw Error(usage);
  if(v.out)writeFileSync(v.out,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify(v.out?{status:result.status,out:v.out,followUp:result.followUp,changes:result.changes,
    candidates:result.candidates?.length,counts:result.counts,next:result.next}:result,null,2));
  return ['LOCAL_REPAIR','INCOMPLETE','RECOVER','PROTECTED','NEED_INPUT','REVIEW','NOT_SET'].includes(result.status)?2:result.status==='BLOCKED'?1:0;
});
