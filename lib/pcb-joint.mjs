import {enginePlan,negotiate,coverageOf} from './router-negotiate.mjs';
import {topology} from './router-global.mjs';
import {entryShift,pairedSearch,matchPath} from './router-search.mjs';
// Plan in a shadow copy. No editor operations or arbitrary board-level imports.
import {recovery} from './policy.mjs';
import {paths} from './pcb-repair.mjs';
import {ruleFor} from './pcb-routing-plan.mjs';
import {tasks} from './pcb-priority.mjs';
import {digest} from './pcb-strategy.mjs';

const dist=(a,b)=>Math.hypot(b[0]-a[0],b[1]-a[1]);
const positive=n=>Number.isFinite(n)&&n>0;
const eps=1e-6;
function runs(q){
  const out=[];
  for(const p of q.points){
    if(out.at(-1)?.layer!==p[2])out.push({layer:p[2],pts:[],d:[],length:0});
    const r=out.at(-1);
    if(r.pts.length)r.length+=dist(r.pts.at(-1),p);
    r.d.push(r.length);r.pts.push(p);
  }
  return out;
}
function pointAt(r,t){
  let i=1;
  while(i<r.d.length-1&&r.d[i]<t*r.length)i++;
  const u=(t*r.length-r.d[i-1])/(r.d[i]-r.d[i-1]);
  return [0,1].map(d=>r.pts[i-1][d]+(r.pts[i][d]-r.pts[i-1][d])*u);
}
function toSegment(p,a,b){
  const x=b[0]-a[0],y=b[1]-a[1];
  const u=Math.min(1,Math.max(0,((p[0]-a[0])*x+(p[1]-a[1])*y)/(x*x+y*y||1)));
  return dist(p,[a[0]+u*x,a[1]+u*y]);
}
function separation(a,b,c,d){
  const side=(x,y,z)=>(y[0]-x[0])*(z[1]-x[1])-(y[1]-x[1])*(z[0]-x[0]);
  if(side(a,b,c)*side(a,b,d)<0&&side(c,d,a)*side(c,d,b)<0)return 0;
  return Math.min(toSegment(a,c,d),toSegment(b,c,d),toSegment(c,a,b),toSegment(d,a,b));
}
const segments=q=>q.points.slice(1).flatMap((p,i)=>q.points[i][2]===p[2]?
  [[q.points[i][0],q.points[i][1],p[0],p[1],p[2]]]:[]);

// Check lower spacing against every same-layer segment. Upper spacing uses
// matching normalized progress within each run, including every corner.
// Only pad-side lead-ins can be uncoupled. No relaxation around a via.
function leadLimits(spec){
  if(spec.breakout===undefined)return [0,0];
  const {sourceMil,targetMil,evidence}=spec.breakout??{};
  if(![sourceMil,targetMil].every(v=>Number.isFinite(v)&&v>=0)||typeof evidence!=='string'||!evidence.trim())
    throw Error('PAIR_ENTRY 缺少焊盘引出段长度或来源');
  return [sourceMil,targetMil];
}
export function pairGeometry(p,n,spec){
  const a=runs(p),b=runs(n),issues=[];
  const result={issues,layers:a.map(r=>r.layer),pLayers:a.map(r=>r.layer),nLayers:b.map(r=>r.layer),
    pRunsMil:a.map(r=>r.length),nRunsMil:b.map(r=>r.length)};
  if(a.length!==b.length||a.some((r,i)=>r.layer!==b[i].layer||!positive(r.length)||!positive(b[i].length))){
    result.cause=a.length!==b.length?'TRANSITION_COUNT':a.some((r,i)=>r.layer!==b[i].layer)?'LAYER_SEQUENCE':'ZERO_LENGTH_RUN';
    issues.push('PAIR_LAYER 有序层或换层不同');return result;
  }
  if(p.width!==n.width)issues.push('PAIR_WIDTH 对内线宽不同');
  const radius=(p.width+n.width)/2;
  const [start,end]=leadLimits(spec);
  let min=Infinity,max=0;
  result.breakoutMil=[start,end];
  for(let k=0;k<a.length;k++){
    const x=a[k],y=b[k];
    const scale=Math.max(x.length,y.length);
    const lo=k===0?start/scale:0,hi=k===a.length-1?1-end/scale:1;
    if(lo>=hi-eps)issues.push('PAIR_ENTRY 引出预算覆盖整段，缺少可检查的耦合主干');
    else{
      // The difference of piecewise-linear points is affine between corners.
      // Include both trim boundaries and every internal vertex of either trace.
      const samples=[lo,hi,...x.d.map(v=>v/x.length),...y.d.map(v=>v/y.length)];
      for(const t of samples)if(t>=lo&&t<=hi)
        max=Math.max(max,dist(pointAt(x,t),pointAt(y,t))-radius);
    }
    for(const z of b)if(z.layer===x.layer)
      for(let i=1;i<x.pts.length;i++)for(let j=1;j<z.pts.length;j++)
        min=Math.min(min,separation(x.pts[i-1],x.pts[i],z.pts[j-1],z.pts[j])-radius);
    if(k>0&&(!positive(spec.maxViaOffsetMil)||dist(x.pts[0],y.pts[0])>spec.maxViaOffsetMil+eps))
      issues.push('PAIR_VIA 换层中心距缺预算或超限');
  }
  const delta=Math.abs(a.reduce((t,r)=>t+r.length,0)-b.reduce((t,r)=>t+r.length,0))*.0254;
  if(!(min+eps>=spec.minGapMil&&max<=spec.maxGapMil+eps))issues.push('PAIR_GAP 对内边距超限');
  if(!(delta<=spec.maxDeltaMm+eps))issues.push('PAIR_SKEW 支路长度差超限');
  return {...result,minGapMil:min,maxGapMil:max,deltaMm:delta};
}

export function shadow(b,parts){
  const board={...b,Line:[...b.Line],Via:[...b.Via]};
  for(const p of parts){
    let id=0;
    for(const [StartX,StartY,EndX,EndY,Layer] of segments(p))
      board.Line.push({id:'trial-'+p.fingerprint+'-'+id++,Net:p.net,Layer,StartX,StartY,EndX,EndY,LineWidth:p.width});
    for(const [X,Y] of p.vias)board.Via.push({id:'trial-'+p.fingerprint+'-'+id++,Net:p.net,X,Y,
      Diameter:p.via.diameter,HoleDiameter:p.via.hole});
  }
  return board;
}

function anchor(b,net,pin,options){
  const [ref,...suffix]=pin.split('.'),c=b.Component.filter(v=>v.Designator===ref);
  const pads=b.Pad.filter(a=>c.length===1&&a.Net===net&&a.id.startsWith(c[0].id)&&
    String(a.PadNumber)===suffix.join('.')&&(!c[0].Pads?.length||c[0].Pads.some(p=>c[0].id+p.primitiveId===a.id)));
  if(pads.length!==1)throw Error('JOINT_PIN 无法唯一核对 '+pin+' / '+net);
  const pad=pads[0],v=options.access?.[pin];
  if(!v)return {point:[pad.X,pad.Y,pad.Layer===12?options.layers[0]:pad.Layer],id:pad.id};
  if(!Array.isArray(v)||v.length!==3||!options.layers.includes(v[2])||
     !b.Via.some(t=>t.Net===net&&dist([t.X,t.Y],v)<.0005))throw Error('ACCESS 缺实测同网过孔 '+pin);
  const marker={id:'@probe-',Designator:'@probe'};
  const probe={...b,Component:[...b.Component,marker],Pad:[...b.Pad,
    {id:marker.id+'1',Net:net,X:v[0],Y:v[1],Layer:v[2],PadNumber:'1'}]};
  if(!Number.isFinite(paths(probe,net,pin)['@probe.1']))throw Error('ACCESS 出口与焊盘不通 '+pin);
  return {point:v,id:pad.id};
}

function optionsFor(s,job,input){
  const cfg=s.routingPlan,g=ruleFor(s,job.id);
  const opt=input.byNet?.[job.id]??{},read=k=>opt[k]??input[k];
  const layers=read('layers')??g.layers;
  if(!Array.isArray(layers)||!layers.length||layers.some(id=>!g.layers.includes(id)))
    throw Error('GROUP_LAYER 联合候选越层 '+job.id);
  const p={layers,autoRetry:read('autoRetry')!==false,bounds:read('bounds')??cfg.bounds,width:read('width')??cfg.widthMil,
    clearance:Math.max(cfg.clearanceMil,read('clearance')??0),
    via:cfg.via,grids:read('grids'),maxStates:read('maxStates'),maxMs:read('maxMs'),
    maxVias:read('maxVias')??g.maxVias,access:read('access'),fallbackEvidence:read('fallbackEvidence')};
  if(job.type==='pair')p.clearance=Math.max(p.clearance,job.spec.minGapMil);
  // Derive trial resolution from this design only. No change to width, clearance or fab limits.
  const step=Math.min(p.width,p.clearance);
  if(!p.grids&&positive(step))p.grids=[2*step,step];
  else if(Array.isArray(p.grids)&&p.grids.length>0&&p.grids.length<3&&
      p.grids.at(-1)>2*step&&positive(step)&&read('autoGrid')!==false)p.grids=[...p.grids,step];
  if(!p.grids||!p.bounds||!positive(p.width)||!positive(p.clearance))throw Error('JOINT_RULE 缺 grids、边界或线宽净距');
  return p;
}

function pairedShift(a,z,opt,spec){
  if(!spec.breakout||!a.concat(z).every(pin=>pin.point[2]===a[0].point[2]))return;
  const [p,n]=a.map(x=>x.point),[q,m]=z.map(x=>x.point);
  const axis=p[1]===q[1]&&n[1]===m[1]?0:p[0]===q[0]&&n[0]===m[0]?1:-1;
  if(axis<0||p[axis]!==n[axis]||q[axis]!==m[axis])return;
  const pitch=n[1-axis]-p[1-axis],gap=Math.abs(pitch)-opt.width;
  if(gap<=spec.maxGapMil)return;
  const maxShift=Math.min(...leadLimits(spec))/Math.SQRT2;
  const shift=Math.min(maxShift,(gap-(Math.max(opt.clearance,spec.minGapMil)+spec.maxGapMil)/2)/2);
  if(shift>0&&gap-2*shift<=spec.maxGapMil+eps)return Math.sign(pitch)*shift;
}

function solve(board,s,job,input,trial,reverse,sync=false,surface=false){
  const {nets,spec}=job,pair=job.type==='pair',opt=optionsFor(s,job,input);
  const pins=[spec.source,...spec.targets].map(v=>pair?v:[v]);
  const anchors=pins.map(row=>row.map((pin,i)=>anchor(board,nets[i],pin,opt)));
  const corridor=input[enginePlan]?.guides?.get(job.id);
  if(corridor)opt.corridors=corridor.filter(c=>opt.layers.includes(c.layer));
  const parts=[],checks=[],loads=[];
  let b=board;
  for(let k=1;k<anchors.length;k++){
    const origin=spec.topology==='star'?0:k-1;
    const existing=nets.map((n,i)=>Number.isFinite(paths(b,n,pins[origin][i])[pins[k][i]]));
    if(existing.some(Boolean)&&!existing.every(Boolean))throw Error('PAIR_PARTIAL 已有单侧连接，先局部复核两侧');
    const found=[];
    if(!existing.every(Boolean)){
      if(pair){
        const limits=leadLimits(spec);
        for(const [side,idx] of [origin,k].entries()){
          const [a,c]=anchors[idx],gap=dist(a.point,c.point)-opt.width;
          if(gap>spec.maxGapMil+eps&&limits[side]*2+eps<gap-spec.maxGapMil)
            return {blocked:'PAIR_ENTRY 焊盘中心间距超出耦合范围，核对真实引出段预算与依据',
              stop:'geometry',target:pins[idx],check:{gapMil:gap,maxGapMil:spec.maxGapMil,side:side?'target':'source'}};
        }
      }
      const shift=pair&&!pins[origin].concat(pins[k]).some(pin=>opt.access?.[pin])&&
        pairedShift(anchors[origin],anchors[k],opt,spec);
      for(const i of reverse?[1,0]:nets.map((_,i)=>i)){
        const leader=found[1-i];
        const p={...opt,net:nets[i],start:anchors[origin][i].point,end:anchors[k][i].point};
        if(surface){
          if(p.start[2]!==p.end[2])return {blocked:'PAIR_LAYER 两端不在同层',stop:'geometry'};
          p.maxVias=0;
          p.grids=[Math.min(p.width,p.clearance,opt.grids.at(-1))];
          p.preferLayer=p.start[2];
          p.autoRetry=false;
        }
        const exits=input[enginePlan]?.exits;
        if(exits){
          const hints=[anchors[origin][i],anchors[k][i]].map(x=>exits.get(x.id)?.to);
          if(hints.some(Boolean))p.exits=hints;
        }
        if(pair&&sync&&!shift){
          const other=1-i,from=anchors[origin][other].point,to=anchors[k][other].point;
          const dx=from[0]-p.start[0],dy=from[1]-p.start[1],gap=Math.hypot(dx,dy)-p.width;
          const parallel=[from[2],to[2],p.end[2]].every(l=>l===p.start[2])&&
            Math.hypot(to[0]-p.end[0]-dx,to[1]-p.end[1]-dy)<1e-6;
          if(parallel&&gap>=p.clearance&&gap<=spec.maxGapMil){
            if(!leader)p[pairedSearch]={net:nets[other],start:from,end:to,maxViaOffsetMil:spec.maxViaOffsetMil};
            else if(leader.method==='paired-track')p[matchPath]=leader.points.map(([x,y,l])=>[x-dx,y-dy,l]);
          }
        }
        if(shift)p[entryShift]=i===0?shift:-shift;
        if(leader)p.follow={segments:segments(leader),pitch:p.width+(spec.minGapMil+spec.maxGapMil)/2};
        const r=trial(b,p);
        if(r.status!=='PREVIEW')return {blocked:r.reason,stop:r.stop,net:nets[i],target:pins[k][i],nearby:r.nearby,
          strategies:r.strategies,untriedLayers:r.untriedLayers,remaining:r.remaining};
        found[i]=r;parts.push(r);b=shadow(b,[r]);
      }
      if(pair){
        // Already routed access vias are outside the pad breakout.
        const atVia=i=>pins[i].some(name=>opt.access?.[name]);
        const bounded=spec.breakout?{...spec,breakout:{...spec.breakout,
          sourceMil:atVia(origin)?0:spec.breakout.sourceMil,targetMil:atVia(k)?0:spec.breakout.targetMil}}:spec;
        const q=pairGeometry(found[0],found[1],bounded);
        if(q.issues.length)return {blocked:q.issues.join(' / '),check:q,target:pins[k]};
        checks.push(q);
      }
    }
    const lengths=nets.map((n,i)=>paths(b,n,pins[0][i],false)[pins[k][i]]);
    if(!lengths.every(Number.isFinite))return {blocked:'TRUNK_OPEN 缺源至负载路径',target:pins[k]};
    if(pair&&Math.abs(lengths[0]-lengths[1])>spec.maxDeltaMm+eps)return {blocked:'PAIR_PATH 源到接收端差值超限',lengths};
    if(spec.maxPathMm!=null&&lengths.some(d=>d>spec.maxPathMm))return {blocked:'TRUNK_LENGTH 负载路径超限',lengths};
    loads.push({pins:pins[k],lengthsMm:lengths});
  }
  if(!parts.length)return {blocked:'JOINT_STALE 路径已存在但飞线未刷新'};
  if(pair){
    const geom=nets.map(net=>({layers:[...new Set(b.Line.filter(l=>l.Net===net).map(l=>l.Layer))].sort(),
      vias:b.Via.filter(v=>v.Net===net).length}));
    if(digest(geom[0])!==digest(geom[1]))return {blocked:'PAIR_EXISTING 含已有扇出的用层或总孔数不一致'};
  }
  return {parts,checks,loads,pads:anchors.flat().map(a=>a.id)};
}

// Reject a known excess without waiting for unrelated byte members to finish.
export function byteChecks(b,s,net){
  const issues=[],missing=[],groups=[];
  for(const group of s.highSpeed?.groups??[]){
    if(!group.members?.some(m=>m[0]===net))continue;
    if(!Number.isFinite(group.maxSpreadMm)||group.maxSpreadMm<0){
      missing.push('BYTE_RULE 缺组内路径预算 '+group.name);continue;
    }
    const measured=[];
    for(const [name,from,to] of group.members){
      try{
        const d=paths(b,name,from,false)[to];
        if(d===undefined)missing.push('BYTE_PIN 缺接收脚 '+name+' '+to);
        if(Number.isFinite(d))measured.push(d);
      }catch(e){missing.push(e.message)}
    }
    if(measured.length<2)continue;
    const spread=Math.max(...measured)-Math.min(...measured);
    groups.push({name:group.name,measured:measured.length,spread});
    if(spread>group.maxSpreadMm+eps)issues.push('BYTE_SPREAD '+group.name+' '+spread.toFixed(3)+' mm 超过 '+group.maxSpreadMm+' mm');
  }
  return {issues,missing,groups};
}

function attemptJob(board,s,job,input,trial,sync,record={}){
  try{
    let r=solve(board,s,job,input,trial,false,sync);
    if(r.blocked&&job.type==='pair'&&!['stage-budget','geometry'].includes(r.stop)&&input.reverse!==false){
      record.retry=job.nets[1];
      const first=r;
      r=solve(board,s,job,input,trial,true);
      if(r.blocked&&!['stage-budget','geometry'].includes(r.stop)&&
          (r.check?.cause||first.check?.cause)&&input.autoRetry!==false&&input.byNet?.[job.id]?.autoRetry!==false){
        const fallback=solve(board,s,job,input,trial,false,false,true);
        record.sameLayer=fallback.blocked??'OK';
        if(!fallback.blocked)return fallback;
        r={...(r.check?.cause?r:first),sameLayer:fallback.blocked};
      }
    }
    return r;
  }catch(e){
    // Input or access problems in one task must never authorize a partial queue.
    if(!/^(?:ACCESS|JOINT_PIN|JOINT_LAYER|PAIR_PARTIAL|PAIR_ENTRY|GROUP_LAYER|JOINT_RULE|TRUNK_|GROUP_FALLBACK|ROUTE_RULE)\b/.test(e.message))throw e;
    return {blocked:e.message,reason:e.message,missing:[e.message],stop:'input'};
  }
}

export function planJoint(board,s,input,trial){
  const ctx=input[enginePlan];
  if(ctx){
    const jobs=topology(board,s);
    if(!jobs.length)return {status:'INCOMPLETE',reason:'JOINT_EMPTY'};
    return negotiate(jobs,ctx.channels,(job,parts)=>{
      const view=shadow(board,parts);
      const r=attemptJob(view,s,job,input,trial,true);
      if(r.blocked)return r;
      const bytes=byteChecks(shadow(view,r.parts),s,job.id);
      if(bytes.issues.length||bytes.missing.length)return {blocked:[...bytes.issues,...bytes.missing].join(' / '),...bytes};
      return r;
    },ctx.limits);
  }
  const queue=tasks(board,s),parts=[],reports=[],pads=[];
  if(!queue.length)return {status:'INCOMPLETE',reason:'JOINT_EMPTY 没有待布差分或多负载网络'};
  let b=board;
  const failures=[],attempts=[];
  const selected=input.inspect;
  if(selected!=null&&(!Array.isArray(selected)||!selected.length||selected.some(id=>!queue.some(j=>j.id===id))))
    throw Error('inspect 需要当前待布的联合任务编号');
  for(const job of queue){
    if(selected&&!selected.includes(job.id))continue;
    const index=attempts.length;
    attempts.push({id:job.id,leader:job.nets[0]});
    const r=attemptJob(b,s,job,input,trial,false,attempts[index]);
    if(r.blocked){
      attempts[index].stop=r.stop;
      failures.push({index,id:job.id,...r});
      // A group can be out of its share while its neighbours still have reservations.
      continue;
    }
    const view=shadow(b,r.parts);
    const bytes=byteChecks(view,s,job.id);
    if(bytes.issues.length||bytes.missing.length){
      failures.push({index,id:job.id,...bytes,blocked:[...bytes.issues,...bytes.missing].join(' / ')});
      continue;
    }
    b=view;parts.push(...r.parts);pads.push(...r.pads);
    reports.push({id:job.id,nets:job.nets,type:job.type,loads:r.loads,checks:r.checks});
  }
  const scope=selected?queue.filter(j=>selected.includes(j.id)):queue;
  const diagnostic={attempts,reports,completed:reports.length,...coverageOf(scope,attempts,reports,failures)};
  if(failures.length){
    const first=failures[0];
    return {status:first.missing?.length&&!first.issues?.length?'INCOMPLETE':'BLOCKED',...first,...diagnostic,failures,
      recovery:recovery(first.blocked.startsWith('PAIR_LAYER')?'PAIR_LAYER':first.stop==='geometry'||first.blocked.startsWith('PAIR_')?'PAIR_GAP':'SEARCH_LIMIT',first.id)};
  }
  if(selected)return {status:'INSPECT-ONLY',...diagnostic};
  return {status:'JOINT-ONLY',parts,pads,...diagnostic};
}
