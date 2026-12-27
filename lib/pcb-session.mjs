import {retrySearch} from './route-recovery.mjs';
import {sameXY} from './router-geometry.mjs';
import {planJoint,shadow} from './pcb-joint.mjs';
import {allocation,tasks} from './pcb-priority.mjs';
import {routingReview,criticalGroup} from './pcb-routing-plan.mjs';
import {planReview} from './copper-plan.mjs';
import {recovery} from './policy.mjs';
import {validBox,contains,intersects,digest,planBranch,survey,signalLayers} from './pcb-strategy.mjs';
import {placementReview} from './placement-review.mjs';
import {reviewQuality} from './pcb-quality.mjs';

const rows=(b,k)=>(b[k]??[]).map(x=>digest(k==='layerList'&&x.layerStatus===2?{...x,layerStatus:1}:x)).sort();
export const placementKey=(b,s)=>digest(['4.1',b.target,b.unit,b.stack,b.rules,b.copperCount,
  ...['Component','Pad','Polyline','layerList'].map(k=>rows(b,k)),s]);
export const routingKey=(b,s)=>digest([placementKey(b,s),...['Line','Via','Arc','Fill','Pour','Poured'].map(k=>rows(b,k))]);


function trial(state,b,s,p,stage){
  return retrySearch(p,q=>singleTrial(state,b,s,q,stage),p.autoRetry===true);
}
function singleTrial(state,b,s,p,stage){
  state.stages??={};
  const used=state.stages[stage]??={searches:0,reused:0,expanded:0,searchMs:0,stops:0};
  const {remaining,row}=allocation(b,s,stage,used,p.net);
  const result=planBranch(b,s,{...p,stageRemaining:s.routingPlan?remaining:undefined},state.branches);
  for(const record of [used,row]){
    if(result.cached)record.reused++;
    else if(result.trials.length){
      record.searches++;record.expanded+=result.expanded;record.searchMs+=result.elapsedMs;
    }else record.stops++;
  }
  return result;
}

export function routeReadiness(state,b,s,{ongoing=false,baseline=false}={}){
  let review;
  try{
    review=routingReview(b,s,signalLayers(b,s),{checkEscape:!ongoing});
  }catch(e){
    return {status:'INCOMPLETE',missing:[e.message],issues:[],warnings:[]};
  }
  const ready=reviewProbes(state,b,s,review,{ongoing,baseline});
  if(!ongoing){
    const findings=placementReview(b,s).missing;
    if(findings.length)return {...ready,status:ready.status==='BLOCKED'?'BLOCKED':'INCOMPLETE',missing:[...(ready.missing??[]),...findings]};
  }
  return ready;
}
// A separate, fully contained two-pin signal may progress while another group is unresolved.
// No joint, byte, clock, power, fallback layer, unverified board or unbounded group qualifies.
function independentSamples(b,s,queue,samples,state){
  const cfg=s.routingPlan,groups=cfg.groups,blocked=groups.filter(g=>
    criticalGroup(s,g)||queue.some(job=>job.nets.some(n=>g.nets.includes(n))));
  if(!queue.length||!blocked.length||blocked.some(g=>!validBox(g.box)||
    b.Pad.some(a=>g.nets.includes(a.Net)&&!contains(g.box,[a.X,a.Y]))))return [];
  const allowed=[];
  for(const sample of samples){
    const {net}=sample,g=groups.find(g=>g.nets.includes(net));
    if(g?.independent!==true||!validBox(g.box)||blocked.includes(g)||
       s.copperPlan?.some(r=>r.net===net)||s.copperTraces?.some(r=>r.net===net)||
       b.Pad.filter(a=>a.Net===net).length!==2||b.rats.items.filter(a=>a.net===net).length!==1)continue;
    const result=state.branches[sample.branch].cache[sample.fingerprint];
    if(result.vias.length||result.points.some(pt=>pt[2]!==g.layers[0]))continue;
    const margin=cfg.clearanceMil+result.width/2;
    const [x,y,u,v]=g.box,inner=[x+margin,y+margin,u-margin,v-margin];
    if(!validBox(inner)||result.points.some(pt=>!contains(inner,pt))||
       blocked.some(r=>intersects(r.box,g.box)))continue;
    allowed.push({net,branch:sample.branch,fingerprint:sample.fingerprint});
  }
  return allowed;
}

function reviewProbes(state,b,s,review,{ongoing=false,baseline=false}={}){
  if(review.status!=='OK'||!review.required)return review;
  const probe=state?.probe;
  const same=probe?.key===placementKey(b,s)&&(ongoing||probe.board===routingKey(b,s));
  const records=same?probe.samples:[];
  const valid=records.filter(r=>{
    const result=state.branches?.[r.branch]?.cache?.[r.fingerprint];
    return result?.status==='PREVIEW'&&result.trials?.length&&result.net===r.net;
  });
  const queue=tasks(b,s),joint=state?.joint;
  const validJoint=joint?.board===routingKey(b,s)&&joint.digest===digest([joint.parts,joint.reports]);
  if(queue.length&&(!validJoint||queue.some(j=>!joint.reports.some(r=>r.id===j.id))))
    review.missing.push('JOINT_REQUIRED 需同版联合试算 '+queue.slice(0,4).map(t=>t.id).join(','));
  const active=new Set(b.rats.items.map(t=>t.net));
  const critical=s.routingPlan.groups.filter(g=>g.nets.some(n=>active.has(n))&&criticalGroup(s,g));
  const need=critical.filter(g=>!valid.some(t=>g.nets.includes(t.net))).map(g=>g.id);
  for(const group of s.highSpeed?.groups??[]){
    const members=(group.members??[]).map(m=>m[0]).filter(n=>active.has(n)&&!/(?:^|_)DQS\d*_[PN]$/i.test(n)&&!s.highSpeed?.pairs?.some(p=>[p.p,p.n].includes(n)));
    if(members.length&&!valid.some(t=>members.includes(t.net)))need.push(group.name+' 数据支路');
  }
  if(need.length)review.missing.push('PROBE_GROUP 缺关键组试算 '+need.join(','));
  if(review.needProbes&&!valid.length)review.missing.push('PROBE_REQUIRED 需实际局部试算');
  const unresolved=review.fanout?.blocked.filter(row=>!valid.some(r=>r.pads.includes(row.pad)))??[];
  if(unresolved.length)review.missing.push('BGA_EXIT 缺局部逃逸证据 '+unresolved.slice(0,6).map(t=>t.ref+'/'+t.pad).join(','));
  if(baseline&&probe?.board!==routingKey(b,s)&&review.needProbes)review.missing.push('PROBE_STALE 需同版试排快照');
  if(review.missing.length)review.status='INCOMPLETE';
  review.probed=valid.length;
  if(!validJoint&&same&&probe.board===routingKey(b,s)&&!unresolved.some(x=>valid.some(v=>v.net===x.net)))
    review.independent=independentSamples(b,s,queue,valid,state);
  
  return review;
}

// One bounded representative branch. Never emit a commit receipt from a probe.
export function probeLayout(state,b,s,p){
  if(state.target&&digest(state.target)!==digest(b.target))throw Error('账本属于其他工程或 PCB');
  const layers=signalLayers(b,s),review=routingReview(b,s,layers);
  if(review.status!=='OK')return review;
  if(!b.rats.items.some(t=>t.net===p.net))throw Error('试算网络不在当前飞线列表');
  const key=placementKey(b,s),board=routingKey(b,s);
  state.target=b.target;
  if(state.probe?.board!==board)state.probe={key,board,samples:[]};
  const sameEnd=(q,pt)=>sameXY(q.x,q.y,pt[0],pt[1]);
  if(!b.rats.items.some(t=>t.net===p.net&&((sameEnd(t.start,p.start)&&sameEnd(t.end,p.end))||
      (sameEnd(t.end,p.start)&&sameEnd(t.start,p.end)))))throw Error('代表试算需匹配同一条实际飞线两端');
  // Out-of-order probes are diagnostic. A new joint plan replaces their samples.
  if(tasks(b,s).some(t=>t.nets.includes(p.net)))throw Error('JOINT_REQUIRED 先联合验证成对路径及全部负载');
  const joint=state.joint?.board===board?state.joint:null;
  const view=joint?shadow(b,joint.parts.slice(joint.cursor)):b;
  const result=trial(state,view,s,p,'probe');
  const {net,branch,fingerprint,status,cached,trials,expanded,elapsedMs,nearby,reason,stop}=result;
  if(status==='PREVIEW'){
    state.probe.samples=state.probe.samples.filter(a=>a.branch!==branch);
    const pads=b.Pad.filter(a=>a.Net===net&&[p.start,p.end].some(pt=>(a.Layer===12||a.Layer===pt[2])&&sameXY(a.X,a.Y,pt[0],pt[1]))).map(a=>a.id);
    state.probe.samples.push({net,branch,fingerprint,pads});
  }
  const event=cached?'CACHE':trials.length?'PROBE':'BUDGET-STOP';
  state.last={event,at:new Date().toISOString(),net,status,expanded,elapsedMs};
  const ready=reviewProbes(state,b,s,review);
  return {status:status==='PREVIEW'?'PROBE-ONLY':status,event,net,stop,reason,expanded,elapsedMs,nearby,
    strategies:result.strategies,untriedLayers:result.untriedLayers,remaining:result.remaining,
    independent:ready.independent,readiness:ready.status,pending:ready.missing.slice(0,4),layers:uniqueLayers(result.points),viaCount:result.vias?.length,
    limits:'代表支路独立试算，不提交，不承诺全组可并行布通。'};
}
const uniqueLayers=points=>[...new Set(points?.map(p=>p[2]))];

export function jointLayout(state,b,s,input){
  if(state.target&&digest(state.target)!==digest(b.target))throw Error('账本属于其他工程或 PCB');
  const review=routingReview(b,s,signalLayers(b,s));
  if(review.status!=='OK')return review;
  const board=routingKey(b,s),key=placementKey(b,s);
  if(state.joint?.board===board&&state.joint.cursor>0&&state.joint.cursor<state.joint.parts.length)
    throw Error('已有部分提交，先用 next 核对后续支路');
  state.target=b.target;
  let result;
  try{result=planJoint(b,s,input,(v,p)=>trial(state,v,s,p,'probe'))}
  catch(e){result={status:'INCOMPLETE',reason:e.message}}
  state.last={event:'JOINT',status:result.status,at:new Date().toISOString(),id:result.id};
  if(result.status!=='JOINT-ONLY'){
    // An unsuccessful replacement must not expose a formerly ready queue.
    // Keep receipts and caches. An inspect-only sample cannot promote or retire a plan.
    if(!input.inspect&&state.joint?.board===board&&state.joint.cursor===0){
      delete state.joint;
      delete state.survey;
      delete state.probe;
      delete state.sampleInputs;
    }
    state.diagnostics={board,at:state.last.at,coverage:result.coverage,attempts:result.attempts,reports:result.reports,
      failures:result.failures,untried:result.untried};
    return result;
  }
  delete state.diagnostics;
  const {reports,pads}=result;
  const parts=result.parts.map(r=>state.branches[r.branch].cache[r.fingerprint]);
  const id=digest([parts,reports]);
  if(state.joint?.board!==board||state.joint.digest!==id||state.probe?.board!==board){
    state.joint={board,key,parts,reports,cursor:0,digest:id};
    state.probe={board,key,samples:parts.map(({branch,fingerprint,net})=>({branch,fingerprint,net,pads}))};
    delete state.survey;
  }
  const ready=reviewProbes(state,b,s,review);
  return {status:result.status,readiness:ready.status,pending:ready.missing.slice(0,6),
    count:parts.length,completed:reports.length,coverage:result.coverage,untried:[],reports,attempts:result.attempts,negotiations:result.negotiations,limits:'联合离线试算，确认后按 next 每次仅提交一个分支'};
}

function waiting(state,key){
  const j=state.joint;
  return j&&j.board===key&&j.cursor<j.parts.length?j:null;
}
export function nextJoint(state,b,s){
  const board=routingKey(b,s),j=waiting(state,board);
  if(!j||j.digest!==digest([j.parts,j.reports]))throw Error('JOINT_STALE 联合候选缺失、已完成或已失效');
  if(state.survey?.id!==board||state.survey.routing!=='OK')throw Error('先确认布局并对同版快照 survey');
  const p=j.parts[j.cursor],{net,branch,fingerprint}=p;
  if(!state.survey.rank.includes(net))throw Error('JOINT_STALE 当前分支已无飞线，先复核');
  const receipt={board,branch,fingerprint,joint:j.digest,index:j.cursor};
  state.lastReuse=receipt;
  state.last={event:'NEXT',net,index:j.cursor,at:new Date().toISOString()};
  return {...p,receipt,event:'NEXT',expanded:0,elapsedMs:0,trials:[],cached:true,remainingParts:j.parts.length-j.cursor-1};
}

export function startSurvey(state,b,s,input={}){
  const plan=survey(b,s,input),key=placementKey(b,s),id=routingKey(b,s);
  if(state.target&&digest(state.target)!==digest(b.target))throw Error('账本属于其他工程或 PCB');
  if(state.failure){
    if((state.failure.pending&&!input.recoveryEvidence?.trim())||!(Date.parse(b.captured)>state.failure.at))
      throw Error('RECOVER 提交尚未返回或需采集失败之后的新快照');
    state.recovered={...state.failure,observed:id,evidence:input.recoveryEvidence};
    delete state.failure;
  }
  state.target=b.target;
  // A read-only preview remains possible without assembly evidence, never a write.
  const prior=state.survey;
  const quality=b.assembly?reviewQuality(b,s,true):null;
  const retain=prior?.key===key&&(prior.id===id||state.saved?.board===id);
  const assembly=quality?.status??(retain?prior.assembly:'INCOMPLETE');
  const pending=quality?.pending??(retain?prior.pending:[])??[];
  const review=planReview(b,s),copper=review.status;
  // Only the last verified save may carry placement evidence across changed copper.
  const ongoing=prior?.key===key&&prior.routing==='OK'&&state.saved?.board===id;
  const readiness=routeReadiness(state,b,s,{ongoing});
  const routing=readiness.status,independent=readiness.independent??[];
  state.survey={id,key,copper,routing,independent,layers:plan.layers,assembly,pending,rank:plan.rank.map(x=>x.net),at:new Date().toISOString()};
  state.last={event:'SURVEY',id,at:state.survey.at,ratlines:plan.ratlines};
  return {...plan,id,assembly,copper,routing,independent,pending:pending.slice(0,5),pendingCount:pending.length,requests:quality?.requests,routingFindings:[...readiness.issues,...readiness.missing].slice(0,5),copperFindings:[...review.issues,...review.missing].slice(0,6),qualityMissing:quality?.missing.slice(0,4),qualityIssues:quality?.blockingIssues.slice(0,4)};
}
export function runBranch(state,b,s,p){
  const key=routingKey(b,s);
  if(state.survey?.id!==key)throw Error('先对同版布局、铜线和叠层运行 survey --state，保留同一账本');
  if(!state.survey.rank.includes(p.net))throw Error('当前飞线清单没有这条待布网络');
  const limited=s.routingPlan&&state.survey.routing!=='OK';
  if(limited&&!state.survey.independent?.some(a=>a.net===p.net))throw Error('先处理分层规划和代表支路试算，再 survey');
  if(waiting(state,key)||tasks(b,s).some(t=>t.nets.includes(p.net)))throw Error('JOINT_REQUIRED 先用 next 按联合计划逐支路复核');
  const result=trial(state,b,s,p,'branch');
  if(limited&&!withinScope(state,result))throw Error('SCOPE 仅可使用已验证的独立支路，几何变化需重试算');
  const event=result.cached?'CACHE':!result.trials.length?'BUDGET-STOP':'SEARCH';
  const stamp={event,at:new Date().toISOString(),net:p.net,board:key,branch:result.branch,fingerprint:result.fingerprint,
    status:result.status,expanded:result.expanded,attempts:result.trials.length,stop:result.stop};
  state.last=stamp;
  if(event==='SEARCH')state.lastSearch=stamp;
  if(result.cached&&result.status==='PREVIEW'&&state.probe?.samples.some(a=>a.fingerprint===result.fingerprint))
    state.lastReuse={board:key,branch:result.branch,fingerprint:result.fingerprint};
  const receipt={board:key,branch:result.branch,fingerprint:result.fingerprint};
  return {...result,receipt,event,...(result.status==='BLOCKED'?{recovery:recovery('SEARCH_LIMIT',p.net)}:{})};
}
function withinScope(state,candidate){
  return !!candidate&&state?.survey?.independent?.some(a=>a.net===candidate.net&&
    a.branch===candidate.branch&&a.fingerprint===candidate.fingerprint);
}
export function verifiedPreview(state,b,s,preview){
  const r=preview.receipt;
  if(!r||r.board!==routingKey(b,s)||state.survey?.id!==r.board)throw Error('快照、叠层或通道已变化，请重新 survey');
  if(s.routingPlan&&state.survey.routing!=='OK'&&!withinScope(state,preview))throw Error('SCOPE 缺已验证的独立支路');
  const joint=waiting(state,r.board);
  if(joint||tasks(b,s).some(t=>t.nets.includes(preview.net))||r.joint){
    const part=joint?.parts[joint.cursor];
    if(!joint||joint.digest!==digest([joint.parts,joint.reports])||r.joint!==joint.digest||
       r.index!==joint.cursor||part.branch!==r.branch||part.fingerprint!==r.fingerprint)
      throw Error('JOINT_ORDER 只能按当前联合计划逐支路提交');
  }
  const original=state.branches?.[r.branch]?.cache?.[r.fingerprint];
  if(original?.status!=='PREVIEW'||!original.trials?.length||preview.status!=='PREVIEW')
    throw Error('缺少对应的成功分支试算');
  const identity=x=>[x.net,x.width,x.points,x.via,x.vias,x.branch,x.fingerprint];
  if(digest(identity(preview))!==digest(identity(original)))throw Error('候选几何、宽度或网络被改写');
  return original;
}

export function recordVerifiedSave(state,b,s,preview,after){
  verifiedPreview(state,b,s,preview);
  if(placementKey(b,s)!==placementKey(after,s))throw Error('保存后布局或板级规则已变化');
  state.saved={...preview.receipt,before:preview.receipt.board,board:routingKey(after,s)};
  if(withinScope(state,preview))state.saved.independentNet=preview.net;
  if(preview.receipt.joint){
    state.joint.cursor++;state.joint.board=state.saved.board;
  }
}

export function copperItems(candidate,layers){
  const {width,points,via,net}=candidate;
  if(!net||!(width>0)||!Number.isFinite(width)||!Array.isArray(points)||points.length<2||
     points.some(p=>p.length!==3||!p.every(Number.isFinite)||!layers.includes(p[2])))throw Error('端点、网络、层或线宽异常');
  const items=[];
  let previous;
  for(let i=1;i<points.length;i++){
    const [x,y,layer]=points[i-1],[u,v,l]=points[i],dx=u-x,dy=v-y;
    if(layer!==l){
      if(dx||dy||!previous||i===points.length-1||!(via?.diameter>via?.hole&&via.hole>0))
        throw Error('换层须先引出，在同一坐标下通孔并继续走线');
      items.push({kind:'via',x,y,hole:via.hole,diameter:via.diameter});previous=null;
    }else{
      if(!dx&&!dy||dx&&dy&&Math.abs(Math.abs(dx)-Math.abs(dy))>1e-6)throw Error('零长或非 45° 走线');
      if(previous&&dx*previous[0]+dy*previous[1]<=0)throw Error('直角、锐角或回折');
      items.push({kind:'line',layer,x,y,u,v,width});previous=[dx,dy];
    }
  }
  return items;
}
export function compilePreview(state,b,s,preview){
  const p=verifiedPreview(state,b,s,preview);
  return copperItems(p,signalLayers(b,s));
}
export function routeEvidence(state,b,s,candidate){
  if(state?.survey?.key!==placementKey(b,s))return '缺同版 survey 账本或布局、规则已变化';
  if(state.survey.assembly!=='OK')return '缺布局装配通过证据，使用 --assembly 快照重新 survey';
  if(state.survey.copper!=='OK')return '缺同版铺铜规划，复核后重新 survey';
  if(state.survey.routing!=='OK'&&!withinScope(state,candidate))return '缺同版分层与可布通性检查';
  if(!(state.lastSearch||state.lastReuse)||!Object.values(state.branches??{}).some(row=>Object.values(row.cache).some(r=>r.status==='PREVIEW'&&r.trials?.length)))
    return '缺真实分支寻路结果，缓存或门禁重跑不能计为新尝试';
}
