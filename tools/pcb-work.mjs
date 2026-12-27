#!/usr/bin/env node
import {routeAction} from '../lib/autonomy.mjs';
import {planReview} from '../lib/copper-plan.mjs';
import {readFileSync, writeFileSync, outputPath, prepareOutput} from '../lib/workspace.mjs';
import {parseArgs} from 'node:util';
import {runMain} from '../lib/eda.mjs';
import {withLedger,survey,signalLayers,searchStats} from '../lib/pcb-strategy.mjs';
import {draftRouting,routingReview,refreshKeepouts} from '../lib/pcb-routing-plan.mjs';
import {routingKey,startSurvey,runBranch,jointLayout,nextJoint,probeLayout,routeReadiness} from '../lib/pcb-session.mjs';
import {compare,highSpeed} from '../lib/pcb-repair.mjs';
import {snapshotGeometry,assessPcb} from './pcb-gate.mjs';
import {copperReview} from '../lib/pcb-copper.mjs';
import {drcReport} from '../lib/pcb-checks.mjs';
import {decideStack} from '../lib/pcb-stack.mjs';

export async function audit(b,s,archive){
  if(b?.unit!=='mil')throw Error('快照单位需为 mil');
  const stack=decideStack(s,b,{partial:false});
  const layers=stack.status==='OK'?signalLayers(b,s):[],drc=drcReport(b.drc,undefined,b),g=await snapshotGeometry(b);
  const checks=assessPcb({...drc,ratlines:b.rats.total},g,{widths:s.widths??{}});
  const speed=highSpeed(b,s.highSpeed),copper=copperReview(b,s,archive);
  const byLayer={},byType={};
  for(const a of g.angleDetails){
    byLayer[a.layer]=(byLayer[a.layer]??0)+1;
    byType[a.type]=(byType[a.type]??0)+1;
  }
  const issues=[...checks.blockers,...stack.issues,...speed.issues,...copper.issues];
  const missing=[...drc.missing,...stack.missing,...speed.missing,...copper.missing];
  if(layers.length){
    const rr=routingReview(b,s,layers,{checkEscape:false});
    issues.push(...rr.issues);missing.push(...rr.missing);
  }
  if(b.rats.hasMore!==false||b.rats.total!==b.rats.items?.length)missing.push('飞线明细不全');
  return {status:issues.length?'BLOCKED':missing.length?'INCOMPLETE':'OFFLINE-ONLY',target:b.target,
    layers,issues,missing,drc,ratlines:b.rats.total,geometry:{pairs:g.rightAngles.length,byLayer,byType,
      non45:g.non45,stubs:g.stubs,details:g.angleDetails},speed,copper};
}

export function residual(b,s,state){
  const counts=new Map(),items=b.rats?.items;
  if(!Array.isArray(items)||b.rats.hasMore!==false||items.length!==b.rats.total||items.some(r=>!r.net))
    return {status:'INCOMPLETE',missing:['飞线明细不完整']};
  for(const {net} of items)counts.set(net,(counts.get(net)??0)+1);
  const pending=[...counts].map(([net,rats])=>({net,rats})).sort((a,b)=>b.rats-a.rats);
  const current=state?.survey?.id===routingKey(b,s)||state?.saved?.board===routingKey(b,s);
  const groups=(s.highSpeed?.groups??[]).map(g=>({name:g.name,
    pending:g.members.map(m=>m[0]).filter(n=>counts.has(n))}));
  return {status:'READBACK',captured:b.captured,ratlines:items.length,pending,groups,
    measuredNets:pending.length,commits:current?searchStats(state).commits:undefined,
    limits:'仅统计所给快照的飞线。无飞线不能替代高速、装配、制造或 DRC 验收。'};
}

export function brief(r){
  const {status,net,layers,ratlines,stop,reason,expanded,elapsedMs,cached,nearby,next,remaining}=r;
  return {coverage:r.coverage,followUp:r.followUp,strategies:r.strategies,attempts:r.attempts,failures:r.failures?.slice(0,4),untried:r.untried,recovery:r.recovery,independent:r.independent,requests:r.requests,pendingCount:r.pendingCount,event:r.event,count:r.count,id:r.id,remainingParts:r.remainingParts,joint:r.joint?.slice(0,6),reports:r.reports?.slice(0,3),byLayer:r.byLayer,readiness:r.readiness,routing:r.routing,routingFindings:r.routingFindings,
    blocked:r.blocked,check:r.check,target:r.target,completed:r.completed,pending:r.pending?.slice(0,10),measuredNets:r.measuredNets,groups:r.groups,commits:r.commits,fanout:r.fanout?.devices,unresolved:r.fanout?.blocked.slice(0,6),warnings:r.warnings?.slice(0,5),copperPlan:r.copperFindings?{status:r.copper,findings:r.copperFindings}:undefined,assembly:r.assembly,qualityMissing:r.qualityMissing,qualityIssues:r.qualityIssues,status,net,layers,ratlines,stop,reason,expanded,elapsedMs,cached,nearby,next,remaining,
    issues:r.issues?.slice(0,5),missing:r.missing?.slice(0,5),affected:r.affected?.length,
    removedOrChanged:r.changed?.length,changedRoutes:r.changedRoutes?.length,newRoutes:r.newRoutes?.length,growth:r.growth?.slice(0,4),points:r.points?.length,
    priorities:r.rank?.slice(0,6),hotspots:r.hotspots?.slice(0,3),pairs:r.geometry?.byType,
    drc:r.drc,copper:r.copper?.layers,speed:r.speed?.issues.slice(0,3)};
}
runMain(import.meta.url,async()=>{
  const {values:v,positionals:[mode,file]}=parseArgs({allowPositionals:true,
    options:Object.fromEntries(['stack','input','state','after','gerber','out'].map(k=>[k,{type:'string'}]))});
  const read=f=>JSON.parse(readFileSync(f,'utf8').replace(/^\uFEFF/,''));
  if(v.out)prepareOutput(v.out,{exclusive:true});
  if(v.state&&['survey','branch','probe','joint','next'].includes(mode))outputPath(v.state);
  if(mode==='stats'&&v.state){
    const stats=searchStats(read(v.state));
    if(v.out){
      writeFileSync(v.out,JSON.stringify(stats,null,2)+'\n',{flag:'wx'});
      for(const stage of Object.values(stats.stages??{}))delete stage.groups;
    }
    console.log(JSON.stringify(stats,null,2));return 0;
  }
  if(!file||!v.stack||!['plan','refresh','escape','probe','joint','next','ready','survey','branch','compare','audit','report'].includes(mode))
    throw Error('pcb-work.mjs plan|refresh|escape|joint|next|probe|ready|survey|branch|compare|audit|report 快照.json --stack 决策.json [--input 规则.json --after 候选.json --state 账本.json --gerber 制造.zip --out 报告.json] 或 stats --state 账本.json');
  const b=read(file),s=read(v.stack),p=v.input?read(v.input):{};
  if(mode!=='audit'&&mode!=='report')signalLayers(b,s);
  let result;
  if(mode==='refresh'){
    if(!v.out)throw Error('refresh 需 --out 新决策文件');
    const draft=refreshKeepouts(b,s,p);
    writeFileSync(v.out,JSON.stringify(draft,null,2)+'\n',{flag:'wx'});
    console.log(JSON.stringify({status:'DRAFT',out:v.out,boxes:draft.routingPlan.viaKeepouts.length,next:'复核固定禁孔、铜区和出口'}));
    return 0;
  }
  if(mode==='report')result=residual(b,s,v.state?read(v.state):null);
  if(mode==='plan'){
    const plan=survey(b,s,p),draft=draftRouting(b,s,plan);
    if(['joint','probe','branch','ready','survey'].includes(mode)&&(['BLOCKED','INCOMPLETE','RECOVER'].includes(result.status)||result.routing==='INCOMPLETE'))
    result.followUp=routeAction(mode==='joint'?{joint:result,reason:result.reason}:{...result,ready:{independent:result.independent?.map(x=>x.net)}});
  if(v.out)writeFileSync(v.out,JSON.stringify(draft,null,2)+'\n',{flag:'wx'});
    console.log(JSON.stringify({status:'DRAFT',out:v.out,groups:draft.routingPlan.groups.length,
      byLayer:plan.byLayer,joint:plan.joint.slice(0,8),priorities:plan.rank.slice(0,5),draft:v.out?undefined:draft},null,2));return 0;
  }
  if(mode==='escape'){
    result=routingReview(b,s,signalLayers(b,s));
    if(result.fanout?.blocked.length&&result.status==='OK')result.status='INCOMPLETE';
  }
  if(mode==='joint')result=withLedger(v.state,(_,state)=>jointLayout(state,b,s,p));
  if(mode==='next')result=withLedger(v.state,(_,state)=>nextJoint(state,b,s));
  if(mode==='probe')result=withLedger(v.state,(_,state)=>probeLayout(state,b,s,{autoRetry:true,...p}));
  if(mode==='ready')result=routeReadiness(v.state?read(v.state):null,b,s,{baseline:true});
  if(mode==='survey')result=v.state?withLedger(v.state,(_,state)=>startSurvey(state,b,s,p)):survey(b,s,p);
  if(mode==='survey'&&!v.state){
    const rr=routingReview(b,s,signalLayers(b,s));
    result.routing=rr.status;result.routingFindings=[...rr.issues,...rr.missing].slice(0,5);
    const q=planReview(b,s);
    result.copper=q.status;result.copperFindings=[...q.issues,...q.missing].slice(0,6);
  }
  if(mode==='branch')result=withLedger(v.state,(_,state)=>runBranch(state,b,s,{autoRetry:true,...p}));
  if(mode==='compare'){
    const after=read(v.after);
    signalLayers(after,s);
    result=compare(b,after,{...p,pairs:[...(p.pairs??[]),...(s.highSpeed?.pairs??[]).map(t=>[t.p,t.n])]});
  }
  if(mode==='audit')result=await audit(b,s,v.gerber?readFileSync(v.gerber,'base64'):undefined);
  if(v.out)writeFileSync(v.out,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify(v.out?{...brief(result),out:v.out}:result,null,2));
  return result.status==='BLOCKED'?1:result.status==='INCOMPLETE'?2:0;
});
