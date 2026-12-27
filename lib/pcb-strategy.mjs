import {outline} from './pcb-outline.mjs';
// Offline resource planning. No editor calls. Only one branch is routed at a time.
import {tasks} from './pcb-priority.mjs';
import {outputPath} from './workspace.mjs';
import {layerDemand,constraints,ruleFor} from './pcb-routing-plan.mjs';
import {reservedFor} from './copper-plan.mjs';
import { createHash } from 'node:crypto';
import {dirname} from 'node:path';
import { mkdirSync, openSync, closeSync, readFileSync, writeFileSync, renameSync, unlinkSync, existsSync } from 'node:fs';
import { decideStack } from './pcb-stack.mjs';
import { route, verifiedLayers, entryShift, pairedSearch, matchPath } from './router-search.mjs';
import {padObstacle,processMasks,disk,capsule,profile,sameXY} from './router-geometry.mjs';

const stable=x=>Array.isArray(x)?x.map(stable):x&&typeof x==='object'?
  Object.fromEntries(Object.keys(x).sort().map(k=>[k,stable(x[k])])):x;
export const digest=x=>createHash('sha256').update(JSON.stringify(stable(x))).digest('hex');
export const validBox=b=>Array.isArray(b)&&b.length===4&&b.every(Number.isFinite)&&b[0]<b[2]&&b[1]<b[3];
export const contains=([x,y,u,v],[a,b])=>a>=x&&a<=u&&b>=y&&b<=v;
export const intersects=([a,b,c,d],[x,y,u,v])=>a<=u&&b<=v&&c>=x&&d>=y;
const box=(a,b,r)=>[Math.min(a[0],b[0])-r,Math.min(a[1],b[1])-r,Math.max(a[0],b[0])+r,Math.max(a[1],b[1])+r];
const priority=n=>/^(?:SW|BST|BOOT|BT|PH|FB|REFIN|REFOUT)\d*$/i.test(n)?0:/DQS|CK_[NP]|CLK|OSC|USB_D|REFCLK/i.test(n)?1:/^DDR|DQ\d|SPI|MISO|MOSI/i.test(n)?2:4;
const power=n=>/^(?:[+]?\d+V\d*|\d+\.\d+V|[ADP]?GND|VIN|VDD\w*|VCC\w*|VBUS|VTT|AVDD)$/i.test(n);
function checkOutline(b,bounds) {
  const {edge}=outline(b);
  if(edge&&(!contains(edge,bounds)||!contains(edge,bounds.slice(2))))throw Error('局部边界超出已读板框');
}
export function signalLayers(b,s){
  if(b?.unit!=='mil')throw Error('快照单位需为 mil');
  const check=decideStack(s,b,{partial:true});
  if(check.status!=='OK')throw Error([...check.issues,...check.missing].join(' / '));
  return b.stack.layers.filter(l=>l.kind==='copper').map(l=>l.layerId).filter(id=>
    check.active.includes(id)&&b.layerList.some(l=>l.id===id&&l.type==='SIGNAL')&&
    (id<=2&&!s.layerRoles?.[id]||/^(signal|routing|信号|信号层)$/i.test(s.layerRoles?.[id])));
}
export function survey(b,s,p={}){
  return demandForLayers(b,s,p,signalLayers(b,s));
}
// Never returned as a survey, never registers a permit. Keep an estimate on layer mismatch.
export function diagnosticDemand(b,s,p={}){
  const check=decideStack(s,b,{partial:true});
  const layers=(b.stack?.layers??[]).filter(l=>l.kind==='copper').map(l=>l.layerId)
    .filter(id=>check.active.includes(id)&&b.layerList.some(l=>l.id===id&&l.type==='SIGNAL')&&
      (id<=2&&!s.layerRoles?.[id]||/^(signal|routing|信号|信号层)$/i.test(s.layerRoles?.[id])));
  if(!layers.length)throw Error('无可核对的实际信号层，仅保留几何候选');
  const {assignments,rank}=demandForLayers(b,s,p,layers);
  return {status:'DIAGNOSTIC_ONLY',stack:check.status,layers,assignments,rank,issues:check.issues,missing:check.missing};
}
function demandForLayers(b,s,p,layers){
  const pitch=p.tileMil??100;
  if(!(Number.isFinite(pitch)&&pitch>=10)||b.rats?.hasMore!==false||b.rats.total!==b.rats.items?.length)throw Error('网格或飞线缺测');
  const demands=new Map();
  for(const {net,start:a,end:z} of b.rats.items){
    if(!net||![a?.x,a?.y,z?.x,z?.y].every(Number.isFinite))throw Error('飞线端点缺测');
    demands.set(net,(demands.get(net)??0)+1);
  }
  const rank=[...demands].map(([net,branches])=>({net,branches,
    priority:p.priority?.[net]??(power(net)?0:priority(net))})).sort((a,b)=>a.priority-b.priority);
  const queue=tasks(b,s);
  for(const r of rank){
    const index=queue.findIndex(j=>j.nets.includes(r.net));
    if(index>=0)r.priority=-10+queue[index].priority;
  }
  rank.sort((a,b)=>a.priority-b.priority);
  const demand=layerDemand(b,s,p,layers,rank,pitch);
  rank.sort((a,b)=>a.priority-b.priority||b.pressure-a.pressure);
  return {status:'PLAN',layers,tileMil:pitch,ratlines:b.rats.total,rank,joint:queue.map(({id,type,nets,spec})=>({id,type,nets,targets:spec.targets?.length})),...demand,
    reserve:rank.filter(r=>r.priority===0).map(r=>r.net),limits:'分层中心截面与飞线投影仅估算压力，未计异形边界和全部净空。未冻结的建议不能写板。'};
}

// Construct conservative obstacles from readback. Additional mask openings and
// mechanical / polygon envelopes must come from the project.
function walls(b,p){
  const obstacles=[...(p.obstacles??[])],viaKeepouts=[...(p.viaKeepouts??[])];
  if(!viaKeepouts.length&&p.layers.length>1)throw Error('缺少焊盘、阻焊与锡膏开口 viaKeepouts');
  for(const box of outline(b).holes){
    obstacles.push({net:'BOARD_CUTOUT',box});viaKeepouts.push(box);
  }
  for(const t of p.reservations??[]){
    if(!validBox(t.box)||!Array.isArray(t.nets)||!Number.isInteger(t.layer))throw Error('通道预留格式错误');
    if(!t.nets.includes(p.net))obstacles.push({box:t.box,layer:t.layer,net:t.nets.join('/')});
  }
  for(const a of b.Pad){
    const r=padObstacle(a,p.envelopes?.[a.id]);
    if(!validBox(r))throw Error('需补充异形焊盘外包络 '+a.id);
    viaKeepouts.push(r);
    if(a.Net!==p.net)obstacles.push({net:a.Net,layer:a.Layer,box:r});
  }
  for(const a of b.Via){
    const r=disk(a.X,a.Y,a.Diameter/2);
    viaKeepouts.push(r);
    if(a.Net!==p.net)obstacles.push({net:a.Net,box:r});
  }
  for(const l of b.Line){
    if(l.Net===p.net)continue;
    const dx=l.EndX-l.StartX,dy=l.EndY-l.StartY,n=dx&&dy?Math.max(1,Math.ceil(Math.hypot(dx,dy)/12)):1;
    if(n>100000)throw Error('走线长度异常');
    const pt=i=>[l.StartX+i*dx/n,l.StartY+i*dy/n];
    for(let i=1;i<=n;i++)obstacles.push({net:l.Net,layer:l.Layer,box:capsule(...pt(i-1),...pt(i),l.LineWidth/2)});
  }
  for(const a of [...b.Arc,...(b.Fill??[]),...b.Pour]){
    if(a.Net===p.net)continue;
    const r=p.envelopes?.[a.id];
    if(!validBox(r))throw Error('弧线或铜区需提供外包络 '+a.id);
    obstacles.push({net:a.Net,layer:a.Layer,box:r});
  }
  if(obstacles.some(o=>!validBox(o.box))||viaKeepouts.some(o=>!validBox(o)))throw Error('障碍或禁孔包络无效');
  return {obstacles,viaKeepouts};
}

export function planBranch(b,s,p,state){
  const sig=signalLayers(b,s);
  if(!b.target?.projectId||!b.target?.documentId||!p?.net||!b.Pad.some(a=>a.Net===p.net)||!Array.isArray(p.layers)||!p.layers.length||new Set(p.layers).size!==p.layers.length||
    p.layers.some(l=>!sig.includes(l))||!validBox(p.bounds)||!p.start||!p.end||
    !contains(p.bounds,p.start)||!contains(p.bounds,p.end)||p.nets||p.requests||p.ends)
    throw Error('仅接受单网单分支、局部边界及实测信号层');
  const masks=processMasks(b,s.routingPlan);
  p=constraints(s,p);
  if(masks.length)p.viaKeepouts.splice(-masks.length,masks.length,...masks);
  const g=ruleFor(s,p.net);
  if(g)p.maxVias=Math.min(p.maxVias,Math.max(0,g.maxVias-b.Via.filter(v=>v.Net===p.net).length));
  checkOutline(b,p.bounds);
  const anchors=[p.start,p.end];
  for(const [x,y,l] of anchors){
    if(!p.layers.includes(l)||!b.Pad.some(a=>a.Net===p.net&&(a.Layer===l||a.Layer===12)&&sameXY(x,y,a.X,a.Y))&&
        !b.Via.some(a=>a.Net===p.net&&sameXY(x,y,a.X,a.Y))&&
        !b.Line.some(a=>a.Net===p.net&&a.Layer===l&&(sameXY(x,y,a.StartX,a.StartY)||sameXY(x,y,a.EndX,a.EndY))))
      throw Error('分支端点未命中同网焊盘、过孔或线端');
  }
  const corridors=p.corridors??[];
  if(!Array.isArray(corridors)||corridors.some(c=>!p.layers.includes(c.layer)||!validBox(c.box)))
    throw Error('优先通道需指定已选层和合法边界');
  const {obstacles,viaKeepouts}=walls(b,p);
  const reserved=reservedFor(s,p.net);
  obstacles.push(...reserved.obstacles);
  viaKeepouts.push(...reserved.viaKeepouts);
  const grids=p.grids??[p.grid],budget=p.maxStates??50000,ms=p.maxMs??3000;
  if(!Array.isArray(grids)||grids.length<1||grids.length>3||new Set(grids).size!==grids.length||
     grids.some((g,i)=>!Number.isFinite(g)||g<=0||i&&g>=grids[i-1])||
     !Number.isInteger(budget)||budget<1||budget>200000||!Number.isInteger(ms)||ms<1||ms>30000)throw Error('需递减的 1–3 档网格、1–200000 状态、1–30000 ms');
  const region=box(p.bounds.slice(0,2),p.bounds.slice(2),p.clearance+Math.max(p.width,p.via?.diameter??0));
  const local=obstacles.filter(o=>intersects(o.box,region)),holes=viaKeepouts.filter(r=>intersects(r,region));
  const base={unit:'mil',net:p.net,start:p.start,end:p.end,width:p.width,clearance:p.clearance,
    via:p.via,maxVias:p.maxVias??2,bendCost:p.bendCost,obstacles:local,viaKeepouts:holes,
    layers:p.layers,bounds:p.bounds,[verifiedLayers]:sig};
  if(p[pairedSearch]){
    const peer=constraints(s,{...p,...p[pairedSearch]});
    const other=walls(b,peer),keep=reservedFor(s,peer.net);
    base[pairedSearch]={...base,maxViaOffsetMil:peer.maxViaOffsetMil,net:peer.net,start:peer.start,end:peer.end,
      obstacles:[...other.obstacles,...keep.obstacles],viaKeepouts:[...other.viaKeepouts,...keep.viaKeepouts]};
  }
  if(p[matchPath])base[matchPath]=p[matchPath];
  const branch=digest([b.target,p.net,[...anchors].sort(),b.stack,b.rules,s.layerRoles,b.Polyline,
    b.Line.filter(a=>a.Net===p.net).map(a=>digest(a)).sort(),
    obstacles.map(o=>JSON.stringify([o.net,o.layer,o.box])).sort(),viaKeepouts.map(x=>x.join(',')).sort()]);
  const fields=['4.1',base,grids,branch,corridors,p.primary??null,p.follow??null,
    local.map(o=>o.box[profile]),holes.map(o=>o[profile])];
  if(p.exits)fields.push(p.exits);
  if(p.preferLayer!=null&&p.layers.includes(p.preferLayer)){
    p.primary=p.preferLayer;
    fields.push(['preferred',p.primary]);
  }
  if(p[pairedSearch])fields.push(p[pairedSearch],base[pairedSearch].obstacles);
  if(p[matchPath])fields.push(p[matchPath]);
  if(p[entryShift])fields.push(p[entryShift]);
  const fingerprint=digest(fields);
  const saved=state[branch]??={left:budget,time:ms,failures:0,cache:{},countUnit:'strategy'};
  // Older ledgers charged one failure per grid. Keep their time, work and cached geometry.
  if(!saved.countUnit){
    saved.failures=Object.values(saved.cache).reduce((n,r)=>r.status==='PREVIEW'?0:n+Number(!!r.trials?.length),0);
    saved.countUnit='strategy';
  }
  if(saved.cache[fingerprint]){
    saved.reused=(saved.reused??0)+1;
    const hit=saved.cache[fingerprint];
    const stop=hit.status==='PREVIEW'?'candidate':saved.failures>=3||saved.left<1||saved.time<1?'replan':'retry';
    return {...hit,stop,cached:true,expanded:0,elapsedMs:0,remaining:Math.max(0,saved.left),trials:[]};
  }
  const cap=p.stageRemaining;
  const fraction=p.reserveRetry===true&&saved.failures<2&&(!cap||cap.searches>1) ? 0.7 : 1;
  const available=Math.ceil(Math.min(saved.left,budget,cap?.states??Infinity)*fraction);
  const allowMs=Math.ceil(Math.min(saved.time,ms,cap?.ms??Infinity)*fraction);
  if(cap&&(cap.searches<=0||cap.states<=0||cap.ms<=0))return {status:'BLOCKED',net:p.net,branch,fingerprint,
    reason:'阶段搜索预算用尽，检查统计和通道',expanded:0,elapsedMs:0,trials:[],stop:'stage-budget',remaining:0};
  if(saved.failures>=3||available<1||allowMs<1)return {status:'BLOCKED',net:p.net,branch,fingerprint,
    reason:'分支预算耗尽，调整实际通道或布局',expanded:0,elapsedMs:0,trials:[],stop:'replan',remaining:Math.max(0,saved.left)};
  const t=performance.now(),deadline=t+allowMs,trials=[];
  const guide=p.follow?.segments??[];
  const follow=q=>{
    if(!guide.length)return 0;
    let nearest=Infinity;
    for(const [x,y,u,v,l] of guide)if(l===q[2]){
      const dx=u-x,dy=v-y,d=Math.max(0,Math.min(1,((q[0]-x)*dx+(q[1]-y)*dy)/(dx*dx+dy*dy||1)));
      nearest=Math.min(nearest,Math.hypot(q[0]-x-d*dx,q[1]-y-d*dy));
    }
    return Math.min(4*p.width,Math.abs(nearest-p.follow.pitch)*.5);
  };
  let expanded=0,best=null;
  const passes=grids.map((grid,i)=>({grid,layers:i===0&&p.start[2]===p.end[2]&&grids.length>1?[p.start[2]]:p.layers}));
  for(const [i,pass] of passes.entries()){
    if(performance.now()>=deadline||expanded>=available)break;
    const maxStates=Math.ceil((available-expanded)/(passes.length-i));
    const passDeadline=i===passes.length-1?deadline:
      performance.now()+Math.max(0,deadline-performance.now())/(passes.length-i);
    // Refine within the coarse route's envelope, never expand to the entire board.
    const bounds=best?base.bounds.map((v,j)=>{
      const xs=best.points.map(q=>q[j%2]),margin=grids[i-1]*3+base.width+base.clearance;
      return j<2?Math.max(v,Math.min(...xs)-margin):Math.min(v,Math.max(...xs)+margin);
    }):base.bounds;
    const exitCost=q=>{
      if(!p.exits)return 0;
      let extra=0;
      for(let j=0;j<2;j++){
        const hint=p.exits[j],pin=anchors[j];
        if(!hint||q[2]!==pin[2])continue;
        const a=hint[0]-pin[0],b=hint[1]-pin[1],length=Math.hypot(a,b);
        if(length>0&&Math.hypot(q[0]-pin[0],q[1]-pin[1])<=length+pass.grid)
          extra+=Math.min(pass.grid,Math.abs((q[0]-pin[0])*b-(q[1]-pin[1])*a)/length);
      }
      return extra;
    };
    const penalty=q=>follow(q)+exitCost(q)+(corridors.length&&!corridors.some(c=>c.layer===q[2]&&contains(c.box,q))?pass.grid:0)+
      (p.primary&&q[2]!==p.primary?pass.grid*.5:0);
    const r=route({...base,...pass,[entryShift]:p[entryShift],bounds,maxStates,deadline:passDeadline,penalty});
    expanded+=r.expanded??0;
    trials.push({...pass,expanded:r.expanded??0,status:r.status,reason:r.reason});
    if(r.status!=='PREVIEW')continue;
    const cost=v=>v.lengthMil+v.vias.length*(p.via?.cost??0)+v.points.length*(p.bendCost??1);
    if(!best||cost(r)<cost(best))best=r;
    if(best.method==='paired-entry'||!best.vias.length&&best.lengthMil<=Math.hypot(p.end[0]-p.start[0],p.end[1]-p.start[1])*1.05)break;
  }
  const elapsedMs=Math.ceil(performance.now()-t);
  saved.left-=expanded;saved.time-=elapsedMs;
  if(best)saved.failures=0;
  else if(trials.length)saved.failures++;
  const hits=new Map(),corridor=box(p.start,p.end,p.width+p.clearance);
  for(const o of local)if(o.net&&intersects(o.box,corridor)&&(o.layer==null||o.layer===12||p.layers.includes(o.layer)))
    hits.set(o.net,(hits.get(o.net)??0)+1);
  const nearby=[...hits.entries()].sort((a,b)=>b[1]-a[1]).slice(0,6).map(([net])=>net);
  const untriedLayers=(g?.layers??sig).filter(layer=>!trials.some(t=>t.layers.includes(layer)));
  const result={net:p.net,untriedLayers,...(best??{status:'BLOCKED',reason:trials.at(-1)?.reason??'预算不足'}),branch,fingerprint,
    trials,expanded,elapsedMs,nearby,cached:false,remaining:Math.max(0,saved.left),
    next:best?'仅候选。复核几何、参考面、与其他分支的冲突和改动范围':untriedLayers.length?
      '本轮未试信号层 '+untriedLayers.join(',')+'，先核对分配、回流与换层出口。单层失败不能推断整板无解':
      '核对局部拥塞候选，换出口或通道，禁止清板'};
  result.stop=best?'candidate':saved.left<=0||saved.time<=0||saved.failures>=3?'replan':'retry';
  saved.cache[fingerprint]=result;
  return result;
}

export function withLedger(path,fn){
  if(!path?.endsWith('.json'))throw Error('须指定项目 --state 预算账本.json');
  path=outputPath(path);
  mkdirSync(dirname(path),{recursive:true});
  const lock=path+'.lock',fd=openSync(lock,'wx');
  try{
    const state=existsSync(path)?JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,'')):{version:1,branches:{}};
    if(state?.version!==1||!state.branches||Array.isArray(state.branches))throw Error('分支账本无效');
    const result=fn(state.branches,state);
    const temp=path+'.'+process.pid+'.tmp';
    writeFileSync(temp,JSON.stringify(state),{flag:'wx'});renameSync(temp,path);
    return result;
  }finally{closeSync(fd);unlinkSync(lock)}
}

export function searchStats(state){
  if(state?.version!==1||!state.branches||Array.isArray(state.branches))throw Error('分支账本无效');
  const rows=Object.values(state.branches);
  const results=rows.flatMap(row=>Object.values(row.cache));
  const total=key=>results.reduce((n,r)=>n+r[key],0);
  const saved=(state.commits??[]).filter(r=>!r.failed),failed=(state.commits??[]).length-saved.length;
  const times=Object.fromEntries(['deltaBatches','payloadBytes','precheckMs','baselineMs','batchMs','editorWriteMs','editorReadMs','saveMs','afterMs','totalMs'].map(k=>[k,saved.reduce((n,r)=>n+(r[k]??0),0)]));
  return {last:state.last,stages:state.stages,commits:{saved:saved.length,failed,...times},survey:state.survey?.id,branches:rows.length,searches:results.filter(r=>r.trials?.length).length,
    reused:rows.reduce((n,r)=>n+(r.reused??0),0),
    blocked:results.filter(r=>r.status==='BLOCKED').length,
    stopped:rows.filter(r=>r.left<=0||r.time<=0||r.failures>=3).length,
    expanded:total('expanded'),searchMs:total('elapsedMs'),
    limits:'searchMs 仅计寻路。commits 单列成功提交，编辑器写入和回读包含于 batchMs。模型和进程启动另计。'};
}
