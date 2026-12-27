// Model-independent, offline API. The caller persists one project ledger.
import {signalLayers,digest,searchStats} from './pcb-strategy.mjs';
import {routingReview,fanout,ruleFor,criticalGroup} from './pcb-routing-plan.mjs';
import {jointLayout,routeReadiness,routingKey,probeLayout,nextJoint,runBranch} from './pcb-session.mjs';
import {endpointCoverage,touches,sameXY} from './router-geometry.mjs';
import {advise} from './router-library.mjs';
import {planChannels,topology} from './router-global.mjs';
import {enginePlan} from './router-negotiate.mjs';
import {cases,recordDecision} from './router-cases.mjs';
import {layoutReview} from './pcb-layout-review.mjs';
import {planReview} from './copper-plan.mjs';
export const protocol='cli-eda.route/1';
const empty=()=>({version:1,branches:{}});
const idsOf=a=>Array.from(new Set(a));
function summary(b,s){
  const planes=(s.copperPlan??[]).filter(t=>['reference','power'].includes(t.role));
  const conflicts=b.Pour.filter(p=>{
    const role=s.layerRoles?.[p.Layer];
    const specs=planes.filter(q=>q.layer===p.Layer);
    return (role==='reference'&&p.Net!==(s.returnPath?.net??'GND'))||
      (specs.length&&!specs.some(q=>q.net===p.Net))||
      (s.returnPath?.layers?.includes(p.Layer)&&s.returnPath.net!==p.Net);
  });
  const missingPlanes=idsOf(b.Pour.filter(p=>!planes.some(z=>z.net===p.Net&&z.layer===p.Layer)).map(p=>p.Layer));
  const power=planes.filter(t=>t.role==='power').map(t=>{
    const pads=b.Pad.filter(p=>p.Net===t.net),[x,y,u,v]=t.zoneMil??[];
    return {net:t.net,layer:t.layer,pads:pads.length,localCenters:pads.filter(p=>p.X>=x&&p.X<=u&&p.Y>=y&&p.Y<=v).length,
      remaining:b.rats.items.filter(r=>r.net===t.net).length,anchors:t.anchors?.length??0};
  });
  const links=s.quality?.modules?.flatMap(m=>m.links??[])??[];
  const layout=layoutReview(b,s);
  return {signals:b.rats.total,lines:b.Line.length,vias:b.Via.length,pours:b.Pour.length,
    unmatchedPourLayers:missingPlanes,conflicts:conflicts.map(x=>[x.Layer,x.Net]),power,
    pins:links.length,measureOnly:links.filter(r=>r.measureOnly).length,
    placement:layout.comparison,orientation:layout.orientation,spans:layout.critical.slice(0,10),layoutWarnings:[...layout.warnings,...layout.missing,...layout.issues]};
}
function advice(issues){
  return idsOf(issues.map(t=>String(t).split(' ')[0])).map(id=>cases(id).find(c=>c.code===id)).filter(Boolean).slice(0,5);
}
// Only combine unambiguous legs from the caller's plan. The draft is never
// installed automatically and deliberately contains no invented timing limits.
function pairDrafts(b,s,issues){
  const pending=new Set(issues.filter(x=>x.startsWith('PAIR_REQUIRED ')).map(x=>x.split(' ').at(-1)));
  if(!pending.size)return [];
  const rows=s.routingPlan?.trunks??[],pins=new Map(),out=[];
  const pads=new Map(b.Pad.map(t=>[t.id,t]));
  for(const c of b.Component)for(const p of c.Pads??[]){
    const pad=pads.get(c.id+p.primitiveId);
    if(pad)pins.set(c.Designator+'.'+pad.PadNumber,pad.Net);
  }
  for(const p of pending){
    if(!/_P$/i.test(p))continue;
    const n=p.slice(0,-1)+'N';
    const legs=[p,n].map(k=>rows.filter(t=>t.net===k));
    if(!pending.has(n)||legs.some(xs=>xs.length!==1))continue;
    const [[a],[z]]=legs;
    if(!a.source||!z.source||!a.targets?.length||a.targets.length!==z.targets?.length||
       a.topology!==z.topology||![a,z].every(t=>[t.source,...t.targets].every(k=>pins.get(k)===t.net)))continue;
    out.push({p,n,source:[a.source,z.source],targets:a.targets.map((t,i)=>[t,z.targets[i]]),
      topology:a.topology,minGapMil:null,maxGapMil:null,maxDeltaMm:null,maxViaOffsetMil:null,
      review:'DRAFT-ONLY 核实接收顺序、端接、间距、换层与引出预算后替换两条单端记录'});
  }
  return out;
}
function trialPlan(b,s,input){
  if(!b?.target?.projectId||!b.target.documentId||b.unit!=='mil'||!Array.isArray(b?.rats?.items)||
     b.rats.hasMore!==false||b.rats.total!==b.rats.items.length)throw Error('SNAPSHOT 需要单板 mil 快照与完整飞线');
  const layers=signalLayers(b,s),review=routingReview(b,s,layers);
  const fan=review.fanout??fanout(b,s,layers);
  const coverage=fan.coverage??endpointCoverage(b);
  const metrics=summary(b,s),issues=idsOf([...review.issues,...review.missing,...fan.missing]);
  if(metrics.conflicts.length)issues.push('LAYER_CONFLICT 核对现有铜区与计划');
  const library=advise(b,s,layers,input.library);
  let channels;
  try{channels=planChannels(b,s,layers,fan,input.global,library.directions)}
  catch(e){
    if(!e.message.startsWith('GLOBAL_BOUNDS'))throw e;
    issues.push(e.message);
    channels={history:[],chosenRound:0,expanded:0,routes:[],layers:[],unplanned:b.rats.total};
  }
  const warnings=[...review.warnings];
  if(metrics.pins&&metrics.pins===metrics.measureOnly)warnings.push('MEASURE_ONLY 关键脚距全部只测量');
  if(metrics.unmatchedPourLayers.length)warnings.push('COPPER_UNMAPPED 存在未登记铜区');
  if(channels.unplanned||channels.history[channels.chosenRound-1]?.excess)warnings.push('CONGESTION 有过载或未覆盖通道');
  const copper=planReview(b,s);
  const base={protocol,offline:true,board:routingKey(b,s),layers,metrics,coverage,fanout:fan,channels,library,issues,warnings,pairDrafts:pairDrafts(b,s,issues),
    copper:{status:copper.status,issues:copper.issues,missing:copper.missing},advice:advice([...issues,...warnings])};
  return {...base,status:issues.length?'INCOMPLETE':'PLAN-ONLY'};
}
function autoProbe(b,s,plan,job,n){
  const group=ruleFor(s,n),ls=group?.layers??plan.layers;
  if(!ls?.length||!s.routingPlan)return;
  const find=pt=>{
    const hits=b.Pad.filter(p=>p.Net===n&&touches(p,pt.x,pt.y)&&(p.Layer===12||ls.includes(p.Layer)));
    if(hits.length===1)return [hits[0].X,hits[0].Y,hits[0].Layer===12?ls[0]:hits[0].Layer];
    if(hits.length>1)return;
    const vias=b.Via.filter(v=>v.Net===n&&touches(v,pt.x,pt.y));
    if(vias.length===1)return [vias[0].X,vias[0].Y,ls[0]];
    const ends=b.Line.filter(t=>t.Net===n&&ls.includes(t.Layer))
      .flatMap(t=>[[t.StartX,t.StartY,t.Layer],[t.EndX,t.EndY,t.Layer]])
      .filter(([x,y])=>sameXY(x,y,pt.x,pt.y));
    if(ends.length&&ends.every(q=>q[2]===ends[0][2]))return ends[0];
  };
  const a=find(job.start),z=find(job.end);
  if(!a||!z)return;
  const c=s.routingPlan,step=Math.min(c.widthMil,c.clearanceMil);
  const r=plan.channels.routes.find(r=>r.id===n);
  return {net:n,start:a,end:z,layers:ls,bounds:c.bounds,grids:[2*step,step],width:c.widthMil,clearance:c.clearanceMil,
    via:c.via,maxVias:group?.maxVias??2,corridors:r?.corridors??[]};
}
function sampleGroups(b,s,plan,ledger,input,jobs){
  const results=[],names=new Set(jobs.flatMap(t=>t.nets)),due=new Set((s.routingPlan?.groups??[])
    .filter(g=>criticalGroup(s,g)||g.independent).map(g=>g.id));
  const todo=[...(input.probes??[])];
  const seen=ledger.probeVisits?.board===plan.board?ledger.probeVisits.groups:[];
  const visited=new Map(seen.map((id,i)=>[id,i]));
  const limit=input.maxProbes??Math.min(64,Math.max(8,due.size,todo.length));
  if(!Number.isSafeInteger(limit)||limit<0||limit>64||todo.length>limit)throw Error('PROBE_LIMIT 最多 64 条显式代表支路');
  if(input.autoProbe!==false){
    const known=new Set(todo.map(p=>ruleFor(s,p.net)?.id??p.net));
    const sampled=new Set((ledger.probe?.board===plan.board?ledger.probe.samples:[]).map(a=>ruleFor(s,a.net)?.id));
    // Put missing groups first when a prior solve exhausted its probe batch.
    const score=r=>{const g=ruleFor(s,r.id);return !g?4:!due.has(g.id)?3:sampled.has(g.id)?2:0};
    const age=r=>visited.get(ruleFor(s,r.id)?.id)??-1;
    const queue=[...plan.channels.routes].sort((a,b)=>score(a)-score(b)||age(a)-age(b));
    for(const r of queue){
      const n=r.id,g=ruleFor(s,n);
      if(todo.length>=limit)break;
      if(names.has(n)||!g||(!due.has(g.id)&&jobs.length)||known.has(g.independent?n:g.id))continue;
      for(const t of b.rats.items.filter(x=>x.net===n)){
        const p=autoProbe(b,s,plan,t,n);
        if(p){todo.push(p);known.add(g.independent?n:g.id);break}
      }
    }
  }
  for(const p of todo){
    try{
      const request={...p,autoRetry:p.autoRetry??input.autoRetry??true};
      const result=probeLayout(ledger,b,s,request);
      results.push({net:p.net,status:result.status,event:result.event,reason:result.reason,layers:result.layers,
        strategies:result.strategies,stop:result.stop,nearby:result.nearby,remaining:result.remaining,
        untriedLayers:result.untriedLayers,...(result.status==='PROBE-ONLY'?{input:request}:{})});
    }catch(e){results.push({net:p.net,status:'INCOMPLETE',reason:e.message})}
  }
  for(const t of results){
    const id=ruleFor(s,t.net)?.id;
    if(id){visited.delete(id);visited.set(id,0)}
  }
  ledger.probeVisits={board:plan.board,groups:[...visited.keys()]};
  return results;
}
// Reuse a verified queue before attempting a single ordinary ratline.
// Always return a preview compatible with the existing guarded commit command.
function oneBranch(b,s,state,input){
  const board=routingKey(b,s),survey=state.survey,j=state.joint;
  if(state.failure)return {protocol,status:'RECOVER',offline:true,reason:'先核对上次写入并使用最新快照 survey'};
  if(survey?.id!==board)throw Error('SURVEY 需要同版 survey --state');
  const preview=p=>({...p,protocol,offline:true});
  if(j?.board===board&&j.cursor<j.parts.length){
    if(input.net&&j.parts[j.cursor].net!==input.net)throw Error('JOINT_ORDER 当前待取 '+j.parts[j.cursor].net);
    return preview(nextJoint(state,b,s));
  }
  if(!s.routingPlan)throw Error('BRANCH_INPUT 无 routingPlan 的简明路径使用 pcb-work branch');
  const limited=survey.routing!=='OK';
  const allow=n=>survey.rank.includes(n)&&(!limited||survey.independent?.some(t=>t.net===n));
  if(input.net&&!allow(input.net))throw Error('BRANCH_SCOPE 当前通道未包含所选网络');
  const allowed=n=>allow(n)&&(!input.net||input.net===n);
  const deferred=[],visited=new Set();
  let first;
  const tryOne=p=>{
    const key=digest([p.net,p.start,p.end]);
    if(visited.has(key))return;
    visited.add(key);
    const result=preview(runBranch(state,b,s,p));
    if(input.net||result.status==='PREVIEW')return deferred.length?{...result,deferred}:result;
    first??=result;
    deferred.push({net:p.net,reason:result.reason,stop:result.stop});
  };
  if(state.sampleInputs?.board===board){
    for(const p of state.sampleInputs.rows)if(allowed(p.net)){
      const chosen=tryOne(p);
      if(chosen)return chosen;
    }
  }
  if(limited&&first)return {...first,deferred};
  if(limited)return {protocol,offline:true,status:'INCOMPLETE',reason:'缺同版独立试算参数，按 ready 核对后使用原参数 branch'};
  const plan=trialPlan(b,s,input);
  if(plan.issues.length)return {protocol,offline:true,status:'INCOMPLETE',issues:plan.issues.slice(0,4)};
  const claimed=new Set(topology(b,s).flatMap(j=>j.nets));
  for(const {id:n} of plan.channels.routes){
    if(!allowed(n)||claimed.has(n)||!ruleFor(s,n))continue;
    for(const t of b.rats.items)if(t.net===n){
      const p=autoProbe(b,s,plan,t,n);
      if(p){
        const chosen=tryOne({...p,autoRetry:input.autoRetry!==false});
        if(chosen)return chosen;
      }
    }
  }
  if(first)return {...first,deferred};
  return {protocol,status:'INCOMPLETE',offline:true,reason:'未定位可自动取端点的普通支路。查剩余飞线、储备铜区或按实际端点指定 branch'};
}
export function runEngine({mode='analyze',board:b,stack:s,input={},state=empty()}){
  if(!['analyze','solve','next'].includes(mode))throw Error('ENGINE_MODE analyze | solve | next');
  if(state.target&&digest(state.target)!==digest(b.target))throw Error('账本属于其他目标');
  if(input.inspect||input.apply||input.nets||input.requests)throw Error('ENGINE_INPUT 使用受支持的离线参数');
  if(mode==='next')return oneBranch(b,s,state,input);
  const plan=trialPlan(b,s,input);
  if(mode==='analyze')return plan;
  const key=digest([protocol,plan.board,input]);
  if(state.failure||state.joint?.board===plan.board&&state.joint.cursor>0&&state.joint.cursor<state.joint.parts.length)
    return {...plan,status:'RECOVER',reason:'保留原队列，先核对上次回执和现场'};
  const before=searchStats(state);
  state.target??=structuredClone(b.target);
  const jobs=topology(b,s),guides=new Map(plan.channels.routes.map(v=>[v.id,v.corridors]));
  const exits=new Map(plan.fanout.exits.map(x=>[x.pad,x]));
  let joint,probes=[];
  if(!plan.issues.length){
    if(input.probes!=null&&!Array.isArray(input.probes)||!Number.isSafeInteger(input.maxProbes??8)||
      (input.maxProbes??8)<0||(input.maxProbes??8)>64||(input.probes?.length??0)>(input.maxProbes??64))
      throw Error('PROBE_LIMIT 探针输入或预算无效');
    if(jobs.length){
      const options={...Object.fromEntries(['autoRetry','grids','maxStates','maxMs'].filter(k=>k in input).map(k=>[k,input[k]])),...input.joint,[enginePlan]:{channels:plan.channels,guides,exits,limits:input.negotiation}};
      if(options.inspect)throw Error('ENGINE_INPUT 诊断请使用 inspect');
      joint=jointLayout(state,b,s,options);
    }
    probes=sampleGroups(b,s,plan,state,input,jobs);
    const rows=new Map();
    for(const q of probes)if(q.input)rows.set(q.net,q.input);
    if(state.sampleInputs?.board===plan.board)for(const q of state.sampleInputs.rows){
      if(!rows.has(q.net)&&!probes.some(x=>x.net===q.net))rows.set(q.net,q);
    }
    state.sampleInputs={board:plan.board,rows:structuredClone([...rows.values()])};
  }
  const ready=routeReadiness(state,b,s,{baseline:true});
  const status=plan.issues.length?'INCOMPLETE':joint&&joint.status!=='JOINT-ONLY'?joint.status:
    plan.copper.status!=='OK'?'INCOMPLETE':
    ready.status==='OK'?'READY-FOR-REVIEW':'INCOMPLETE';
  const after=searchStats(state);
  const work={searches:after.searches-before.searches,reused:after.reused-before.reused,
    expanded:after.expanded-before.expanded,searchMs:after.searchMs-before.searchMs};
  const decision={key,status,work,completed:joint?.completed??0,coverage:joint?.coverage,first:joint?.failures?.[0]?.id??probes.find(p=>p.status!=='PROBE-ONLY')?.net,
    reason:joint?.failures?.[0]?.blocked??plan.issues[0]??probes.find(p=>p.reason)?.reason,chosenRound:plan.channels.chosenRound,
    displaced:joint?.negotiations??[],probes:probes.filter(p=>p.status==='PROBE-ONLY').length};
  if(state.decisions?.at(-1)?.key!==key||work.searches)recordDecision(state,decision);
  const actions=advice([...(joint?.failures??[]).map(t=>t.blocked),
    ...(joint?.negotiations?.length?['CONGESTION']:[]),...(joint?.failures?.some(t=>t.stop==='replan')?['SEARCH_LIMIT']:[])]);
  return {...plan,status,joint,probes,work,decision,advice:[...actions,...plan.advice].slice(0,5),
    ready:{status:ready.status,pending:ready.missing,issues:ready.issues,independent:ready.independent?.map(v=>v.net)??[]}};
}
export function compact(r){
  if(r.receipt)return {protocol,status:r.status,offline:true,followUp:r.followUp,deferred:r.deferred,net:r.net,event:r.event,steps:r.points?.length,
    vias:r.vias?.length,reason:r.reason,recovery:r.recovery};
  if(!r.channels)return r;
  return {protocol:r.protocol,status:r.status,offline:true,gate:r.gate,followUp:r.followUp,board:r.board,layers:r.channels.layers,
    library:r.library,coverage:r.coverage,fanout:r.fanout.devices,rounds:r.channels.history,chosenRound:r.channels.chosenRound,guidedExpansions:r.channels.guidedExpansions??0,unplanned:r.channels.unplanned,
    copper:{status:r.copper.status,issues:r.copper.issues.slice(0,2),missing:r.copper.missing.slice(0,2)},
    issues:r.issues.slice(0,5),issueCount:r.issues.length,pairDrafts:r.pairDrafts.length,warnings:r.warnings.slice(0,5),advice:r.advice,reason:r.reason,
    joint:r.joint&&{status:r.joint.status,completed:r.joint.completed,count:r.joint.count,coverage:r.joint.coverage,untried:r.joint.untried,
      failedIds:r.joint.failures?.map(f=>f.id),failures:r.joint.failures?.slice(0,4),
      negotiations:r.joint.negotiations,reason:r.joint.reason},work:r.work,ready:r.ready,
    probes:r.probes?.map(({net,event,status,reason,stop,strategies,untriedLayers})=>({net,event,status,reason,stop,
      attempts:strategies?.filter(x=>x.searched).length,untriedLayers}))};
}
