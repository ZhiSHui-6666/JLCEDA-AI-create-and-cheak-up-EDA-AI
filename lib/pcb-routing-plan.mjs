import {createHash} from 'node:crypto';
import {outline} from './pcb-outline.mjs';
// Layer IDs are editor IDs. Resource estimates never authorize a write.
import {policyCheck} from './pcb-priority.mjs';
import {crosses} from './router-search.mjs';
import {padObstacle,padBounds as padBox,expanded,touches as at,processMasks,endpointCoverage} from './router-geometry.mjs';
import {boxOk} from './copper-plan.mjs';
const positive=x=>Number.isFinite(x)&&x>0;
const name=n=>typeof n==='string'&&n.trim();
const array=x=>Array.isArray(x)?x:[];
const grow=([x,y,u,v],r)=>[x-r,y-r,u+r,v+r];
const around=(x,y,r)=>[x-r,y-r,x+r,y+r];
const segment=(a,b,r)=>grow([Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[0],b[0]),Math.max(a[1],b[1])],r);
const unique=a=>[...new Set(a)];
const endpoint=p=>[p.x,p.y];
const pair=n=>n.replace(/_([PN])$/i,'');
const key=(x,y,t)=>Math.floor(x/t)+','+Math.floor(y/t);
const isFast=n=>/DQS|CLK|DDR|DRAM|(?:^|_)(?:DQ\d+|CK_[PN]|USB_D[PM])(?:$|_)/i.test(n);
export const ruleFor=(s,n)=>array(s.routingPlan?.groups).find(g=>array(g?.nets).includes(n));
function paired(s){
  return [...array(s.highSpeed?.pairs).map(t=>[t.p,t.n]),
    ...array(s.highSpeed?.groups).map(g=>array(g.members).map(t=>t[0]))];
}
export function criticalGroup(s,g){
  return !!g.critical||g.nets.some(isFast)||paired(s).some(ns=>ns.some(n=>g.nets.includes(n)));
}
function planeOnly(s,n){
  return s.copperPlan?.some?.(p=>p?.net===n&&['reference','power'].includes(p.role));
}

function demandGroups(s,p,items){
  const alias=new Map();
  for(const nets of paired(s)){
    const first=nets.find(n=>alias.has(n)),id=first?alias.get(first):nets[0];
    for(const n of nets)alias.set(n,id);
  }
  const groups=new Map();
  for(const rat of items){
    const n=rat.net,g=ruleFor(s,n);
    const id=g?.id??p.groups?.[n]??alias.get(n)??pair(n);
    if(!groups.has(id))groups.set(id,{id,nets:[],rats:[],rule:g});
    const row=groups.get(id);
    if(!row.nets.includes(n))row.nets.push(n);
    row.rats.push(rat);
  }
  return groups;
}
// Estimate capacity per physical signal layer. Free width is a union of
// unoccupied intervals on centre cuts. No dividing occupancy by layer count.
export function layerDemand(b,s,p,layers,rank,tile){
  const plan=s.routingPlan??{},maps=new Map(layers.map(id=>[id,new Map()]));
  if(!layers.length)throw Error('缺少可分配的信号层');
  const pitch=positive(plan.widthMil)&&positive(plan.clearanceMil)?plan.widthMil+plan.clearanceMil:null;
  const cell=(id,x,y)=>{
    const m=maps.get(id),tileId=key(x,y,tile);
    if(!m.has(tileId))m.set(tileId,{layer:id,tile:tileId,pads:0,vias:0,tracks:0,cuts:[[],[]],nets:new Set()});
    return m.get(tileId);
  };
  function add(id,box,field){
    if(!boxOk(box))return;
    const [x,y,u,v]=box.map(t=>Math.floor(t/tile));
    if(![x,y,u,v].every(Number.isSafeInteger)||(u-x+1)*(v-y+1)>100000)throw Error('占用包络超过网格范围');
    for(let i=x;i<=u;i++)for(let j=y;j<=v;j++){
      const q=cell(id,(i+.5)*tile,(j+.5)*tile);
      q[field]++;
      for(const d of [0,1]){
        const middle=([j,i][d]+.5)*tile,lo=[i,j][d]*tile;
        if(box[1-d]<=middle&&box[3-d]>=middle)
          q.cuts[d].push([Math.max(lo,box[d]),Math.min(lo+tile,box[d+2])]);
      }
    }
  }
  for(const pad of b.Pad)for(const id of layers)if(pad.Layer===id||pad.Layer===12)
    add(id,padBox(pad)??plan.envelopes?.[pad.id],'pads');
  for(const v of b.Via)for(const id of layers)add(id,around(v.X,v.Y,v.Diameter/2),'vias');
  for(const t of b.Line)if(maps.has(t.Layer)){
    const x=t.StartX,y=t.StartY,dx=t.EndX-x,dy=t.EndY-y;
    const count=Math.max(1,Math.ceil(Math.hypot(dx,dy)*2/tile));
    if(count>100000)throw Error('走线超出规划范围');
    const pt=i=>[x+dx*i/count,y+dy*i/count];
    for(let i=1;i<=count;i++)add(t.Layer,segment(pt(i-1),pt(i),t.LineWidth/2),'tracks');
  }
  for(const p of array(s.copperPlan))if(maps.has(p.layer)&&boxOk(p.exclusiveMil))add(p.layer,p.exclusiveMil,'tracks');
  const available=cuts=>{
    let free=tile,last=-Infinity;
    for(const [a,b] of cuts.sort((a,b)=>a[0]-b[0])){
      free-=Math.max(0,b-Math.max(last,a));last=Math.max(last,b);
    }
    return Math.max(0,free);
  };
  function score(c){
    const free=c.remaining??=Math.min(...c.cuts.map(available));
    c.capacity=pitch?Math.floor((free+1e-7)/pitch):null;
    c.freeMil=+free.toFixed(2);
    return c.nets.size*3+c.vias*2+c.pads+c.tracks+Math.round(10*(1-free/tile));
  }
  const assignments=[],groups=demandGroups(s,p,b.rats.items),done=new Set();
  const rankByNet=new Map(rank.map(r=>[r.net,r]));
  const padsByNet=new Map(),groupFor=new Map();
  for(const pad of b.Pad){if(!padsByNet.has(pad.Net))padsByNet.set(pad.Net,[]);padsByNet.get(pad.Net).push(pad)}
  for(const g of groups.values())for(const n of g.nets)groupFor.set(n,g);
  for(const r of rank){
    const group=groupFor.get(r.net);
    if(!group||done.has(group.id))continue;
    done.add(group.id);
    const eligible=layers.filter(id=>!group.rule||array(group.rule.layers).includes(id));
    if(!eligible.length)throw Error('GROUP_LAYER 无已分配的可用信号层 '+group.id);
    const candidates=eligible.map(id=>{
      const cells=new Set();
      for(const rat of group.rats){
        const [x,y]=endpoint(rat.start),[u,v]=endpoint(rat.end);
        const count=Math.max(1,Math.ceil(Math.hypot(x-u,y-v)*2/tile));
        if(!Number.isFinite(count)||count>100000)throw Error('飞线坐标无效');
        for(let i=0;i<=count;i++)cells.add(cell(id,x+(u-x)*i/count,y+(v-y)*i/count));
      }
      let cost=0;
      for(const t of cells)cost=Math.max(cost,score(t));
      const access=group.rats.reduce((t,a)=>t+[a.start,a.end].filter(pt=>
        !(padsByNet.get(a.net)??[]).some(p=>(p.Layer===id||p.Layer===12)&&at(p,pt.x,pt.y))).length,0);
      return {id,cells,cost,rank:cost+access};
    }).sort((a,b)=>a.rank-b.rank);
    const first=candidates.find(t=>t.id===group.rule?.layers?.[0])??candidates[0];
    const copper=group.nets.every(n=>planeOnly(s,n))&&!group.rule;
    if(!copper)for(const t of first.cells)for(const net of group.nets)t.nets.add(net);
    const row={id:group.id,nets:group.nets,primary:copper?null:first.id,
      allowed:group.rule?.layers,alternatives:candidates.filter(v=>v!==first).map(v=>({layer:v.id,pressure:v.cost})),
      mode:copper?'copper':group.rule?'planned':'proposal'};
    assignments.push(row);
    for(const n of group.nets)Object.assign(rankByNet.get(n),{group:group.id,primary:row.primary,pressure:first.cost});
  }
  const hotspots=[],byLayer=[];
  for(const [layer,map] of maps){
    let over=0;
    for(const t of map.values()){
      const pressure=score(t),demand=t.nets.size;
      if(demand&&t.capacity!==null&&demand>t.capacity)over++;
      if(pressure)hotspots.push({layer,tile:t.tile,pressure,freeMil:t.freeMil,capacity:t.capacity,demand,
        pads:t.pads,vias:t.vias,tracks:t.tracks,nets:[...t.nets].slice(0,8)});
    }
    byLayer.push({layer,assigned:assignments.filter(a=>a.primary===layer).flatMap(a=>a.nets).length,
      overloadTiles:over,peak:hotspots.filter(t=>t.layer===layer).sort((a,b)=>b.pressure-a.pressure)[0]});
  }
  return {byLayer,assignments,hotspots:hotspots.sort((a,b)=>b.pressure-a.pressure).slice(0,10)};
}

export function arraysOnBoard(b,s){
  const ids=new Map((b.Pad??[]).map(a=>[a.id,a]));
  return (b.Component??[]).flatMap(c=>{
    const pads=array(c.Pads).map(a=>ids.get(c.id+a.primitiveId)).filter(Boolean);
    if(!array(s.routingPlan?.bgaRefs).includes(c.Designator)&&
       !/BGA|CSP/i.test(c.Footprint?.name??'')&&
       pads.filter(a=>/^[A-Z]{1,2}\d{1,3}$/i.test(a.PadNumber)).length<16)return [];
    return [{ref:c.Designator,pads,count:c.Pads?.length,layer:c.Layer}];
  });
}

// Fanout proposals do not create vias. Honour physical pad envelopes on all
// layers, solder-mask exclusions, same-net no-drill areas and selected exits.
export function fanout(b,s,layers){
  const cfg=s.routingPlan??{},blocked=[],missing=[],devices=[],exits=[],proposals=[];
  const work=arraysOnBoard(b,s),v=cfg.via;
  const viaAllowed=positive(v?.diameter)&&positive(v?.hole)&&v.diameter>v.hole&&
    array(cfg.viaKeepouts).length>0&&cfg.viaKeepouts.every(boxOk)&&name(cfg.maskEvidence);
  if(array(cfg.bgaRefs).some(ref=>!work.some(a=>a.ref===ref)))missing.push('BGA_REF 登记的封装未找到');
  if(!work.length)return {devices,exits,blocked,missing};
  if(!positive(cfg.widthMil)||!positive(cfg.clearanceMil)||!boxOk(cfg.bounds)){
    missing.push('BGA_RULES 需板内范围、线宽净距、孔径外径、开窗禁孔包络及依据');
    return {devices,exits,blocked,missing};
  }
  const pads=b.Pad.map(a=>({...a,box:padObstacle(a,cfg.envelopes?.[a.id])}));
  if(pads.some(a=>!boxOk(a.box)))missing.push('BGA_PAD 缺异形焊盘包络');
  const hard=[...array(b.Pour),...array(b.Fill),...array(b.Arc)].map(a=>({net:a.Net,layer:a.Layer,box:cfg.envelopes?.[a.id]}));
  if(hard.some(a=>!boxOk(a.box)))missing.push('BGA_COPPER 缺局部铜区或弧线包络');
  if(missing.length)return {devices,exits,blocked,missing};
  for(const z of array(s.copperPlan))if(boxOk(z.exclusiveMil))hard.push({net:z.net,layer:z.layer,box:z.exclusiveMil});
  for(const z of array(cfg.groups))if(z.exclusive&&boxOk(z.box))hard.push({nets:z.nets,layer:z.layers[0],box:z.box});
  const copper=b.Line.map(a=>({net:a.Net,layer:a.Layer,box:segment([a.StartX,a.StartY],[a.EndX,a.EndY],a.LineWidth/2)}));
  for(const a of b.Via)copper.push({net:a.Net,box:around(a.X,a.Y,a.Diameter/2)});
  const drills=processMasks(b,cfg).concat(pads.map(a=>a.box)),usedVias=new Map(),endpoints=new Map();
  for(const v of b.Via)usedVias.set(v.Net,(usedVias.get(v.Net)??0)+1);
  for(const t of array(b.rats?.items)){
    if(!endpoints.has(t.net))endpoints.set(t.net,[]);
    endpoints.get(t.net).push(t.start,t.end);
  }
  const inside=(p,r)=>p.every((x,i)=>x>=cfg.bounds[i]+r&&x<=cfg.bounds[i+2]-r);
  for(const {ref,pads:balls,layer,count} of work){
    if(!balls.length||count!==balls.length||!layers.includes(layer)){
      missing.push('BGA_PADS '+ref+' 焊盘归属或贴装层缺测');continue;
    }
    const axis=k=>unique(balls.map(a=>+a[k].toFixed(3))).sort((a,b)=>a-b);
    const xs=axis('X'),ys=axis('Y');
    const step=values=>Math.min(...values.slice(1).map((x,i)=>x-values[i]));
    const pitch=Math.min(step(xs),step(ys));
    if(!positive(pitch)||xs.length<2||ys.length<2){missing.push('BGA_PITCH '+ref+' 球阵间距缺测');continue}
    const index=exits.length,stuck=blocked.length;
    const ring=a=>Math.min(a.X-xs[0],xs.at(-1)-a.X,a.Y-ys[0],ys.at(-1)-a.Y);
    for(const a of balls.filter(a=>a.Net).sort((a,b)=>ring(b)-ring(a))){
      if(b.Line.some(l=>l.Net===a.Net&&l.Layer===layer&&(at(a,l.StartX,l.StartY)||at(a,l.EndX,l.EndY))))continue;
      if(!endpoints.get(a.Net)?.some(p=>at(a,p.x,p.y)))continue;
      const rule=ruleFor(s,a.Net),start=[a.X,a.Y],r=cfg.widthMil/2+cfg.clearanceMil,m=(v?.diameter??0)/2+cfg.clearanceMil;
      const other=array(rule?.layers).find(id=>id!==layer&&layers.includes(id))??
        (rule?undefined:layers.find(id=>id!==layer));
      const nearPlane=array(s.copperPlan).find(t=>t.net===a.Net&&t.layer!==layer&&['reference','power'].includes(t.role));
      const options=[];
      const dirs=[[-1,0],[1,0],[0,-1],[0,1]];
      if(!rule||rule.layers.includes(layer))for(const [dx,dy] of dirs){
        const length=(dx<0?a.X-xs[0]:dx?xs.at(-1)-a.X:dy<0?a.Y-ys[0]:ys.at(-1)-a.Y)+pitch*.65;
        options.push({kind:'edge',to:[a.X+dx*length,a.Y+dy*length],target:layer,length});
      }
      if(viaAllowed&&(other!=null||nearPlane)&&(!rule||rule.layers.includes(layer)&&(usedVias.get(a.Net)??0)<rule.maxVias))for(const dx of [-1,1])for(const dy of [-1,1])
        options.push({kind:'via',to:[a.X+dx*pitch/2,a.Y+dy*pitch/2],target:nearPlane?.layer??other,length:pitch});
      const ends=endpoints.get(a.Net).filter(p=>!at(a,p.x,p.y));
      const toward=to=>ends.length?Math.min(...ends.map(p=>Math.hypot(p.x-to[0],p.y-to[1]))):0;
      // Prefer short open edge exits, even on the second ring. A plane
      // connection still needs a planned path to its own layer.
      const score=o=>o.length+toward(o.to)+(o.kind==='via'?(nearPlane?0:pitch*1.5):nearPlane?pitch*2:0);
      const legal=options.filter(o=>o.kind==='via'||o.length<=pitch*1.66||!viaAllowed)
        .sort((a,b)=>score(a)-score(b)).find(({to,kind})=>{
        if(!inside(to,kind==='edge'?r:m))return false;
        if(pads.some(p=>p.id!==a.id&&(p.Layer===layer||p.Layer===12)&&crosses(start,to,expanded(p.box,r))))return false;
        if(kind==='via'&&drills.some(q=>crosses(to,to,expanded(q,m))))return false;
        for(const obj of [hard,copper,proposals])if(obj.some(o=>o.net!==a.Net&&!o.nets?.includes(a.Net)&&
          ((o.layer==null||o.layer===layer)&&crosses(start,to,grow(o.box,r))||
            kind==='via'&&crosses(to,to,grow(o.box,m)))))return false;
        return kind!=='via'||!b.Via.some(p=>Math.hypot(p.X-to[0],p.Y-to[1])<=m+p.Diameter/2);
      });
      const id={ref,pad:a.id,net:a.Net};
      if(!legal){blocked.push({...id,reason:viaAllowed?'NO_EXIT':'NO_DRILL_EVIDENCE'});continue}
      exits.push({...id,layer,kind:legal.kind,to:legal.to,target:legal.target,
        reason:legal.kind==='edge'?'DIRECT':nearPlane?'PLANE':'INNER_OR_BLOCKED'});
      proposals.push({net:a.Net,layer,box:segment(start,legal.to,cfg.widthMil/2)});
      if(legal.kind==='via'){
        usedVias.set(a.Net,(usedVias.get(a.Net)??0)+1);
        const box=around(...legal.to,v.diameter/2);
        drills.push(box);proposals.push({net:a.Net,box});
      }
    }
    const selected=exits.slice(index),direct=selected.filter(e=>e.kind==='edge').length;
    devices.push({ref,pitchMil:pitch,proposed:selected.length,direct,drill:selected.length-direct,unresolved:blocked.length-stuck});
  }
  const coverage=endpointCoverage(b);
  if(coverage.ambiguous)missing.push('ENDPOINT_AMBIGUOUS 存在多个同网焊盘，核对端点归属');
  if(work.length&&coverage.unmatched)missing.push('ENDPOINT_MISSING 未匹配飞线端点 '+coverage.unmatched);
  return {devices,exits,blocked,missing,coverage};
}

export function constraints(s,p){
  const cfg=s.routingPlan;
  if(!cfg)return p;
  const group=ruleFor(s,p.net),g=group?.layers;
  if(g&&p.layers.some(l=>!g.includes(l)))throw Error('GROUP_LAYER '+p.net+' 使用未分配层');
  if(g&&!p.layers.includes(g[0])&&p.layers.some(l=>l!==p.start[2]&&l!==p.end[2])&&!name(p.fallbackEvidence))
    throw Error('GROUP_FALLBACK 改用备用层需说明首选通道受阻依据');
  if(cfg.via&&p.layers.length>1&&(!p.via||p.via.diameter!==cfg.via.diameter||p.via.hole!==cfg.via.hole))
    throw Error('ROUTE_RULE 试算孔规格与已登记工艺不一致');
  if(p.width<cfg.widthMil||p.clearance<cfg.clearanceMil)throw Error('ROUTE_RULE 线宽或净距低于规划值');
  const reservations=[...array(p.reservations)],corridors=[...array(p.corridors)];
  for(const r of array(cfg.groups))if(boxOk(r.box)){
    if(r.exclusive)reservations.push({box:r.box,nets:r.nets,layer:r.layers[0]});
    if(r===group&&p.layers.includes(r.layers[0]))corridors.push({layer:r.layers[0],box:r.box});
  }
  return {...p,corridors,reservations,viaKeepouts:[...array(p.viaKeepouts),...array(cfg.viaKeepouts)],
    envelopes:{...p.envelopes,...cfg.envelopes},primary:g?.[0],
    maxVias:Math.min(p.maxVias??2,group?.maxVias??Infinity)};
}

function padRevision(b){
  const rows=b.Pad.map(p=>JSON.stringify([p.id,p.X,p.Y,p.Layer,p.Rotation,p.Pad,p.Net])).sort();
  return createHash('sha256').update(JSON.stringify([b.target,rows,outline(b)])).digest('hex');
}
// Keep explicit process exclusions separate. Never infer which old boxes may be discarded.
export function refreshKeepouts(b,s,input={}){
  const cfg=s.routingPlan;
  if(!cfg||!Array.isArray(b.Pad)||!b.Pad.length)throw Error('缺布局或 routingPlan');
  const source=input.keepouts??cfg.keepouts;
  if(!source||!Array.isArray(source.fixed)||!source.fixed.every(boxOk)||!name(source.evidence)||
     !Number.isFinite(source.marginMil)||source.marginMil<0)throw Error('需明确固定禁孔框 fixed、额外开窗余量 marginMil 及 evidence');
  const boxes=b.Pad.map(p=>padBox(p));
  if(!boxes.every(boxOk))throw Error('需补异形焊盘实际包络');
  const fixed=source.fixed;
  const viaKeepouts=[...fixed,...outline(b).holes,...boxes.map(box=>grow(box,source.marginMil))];
  return {...s,routingPlan:{...cfg,viaKeepouts,keepouts:source,maskEvidence:source.evidence,padRevision:padRevision(b)}};
}

export function routingReview(b,s,layers,{checkEscape=true}={}){
  const issues=[],missing=[],warnings=[],cfg=s.routingPlan,groups=array(cfg?.groups);
  const rats=array(b.rats?.items),sig=unique(rats.map(t=>t.net).filter(n=>!planeOnly(s,n)));
  const required=b.copperCount>2||arraysOnBoard(b,s).length>0||!!cfg||!!s.highSpeed?.pairs?.length;
  const needProbes=required&&sig.length>0;
  function report(fan){
    return {status:issues.length?'BLOCKED':missing.length?'INCOMPLETE':'OK',required,needProbes,
      issues:unique(issues),missing:unique(missing),warnings:unique(warnings),fanout:fan};
  }
  if(!required)return report();
  if(!cfg){missing.push('PLAN_REQUIRED 多层或球阵板需先用 pcb-work plan 制定 routingPlan');return report()}
  if(cfg.padRevision&&cfg.padRevision!==padRevision(b))missing.push('KEEPOUT_STALE 摆位变化，使用 refresh 重算禁孔区并核对铜区');
  policyCheck(b,s,issues,missing);
  for(const [key,limits] of Object.entries(cfg.budgets??{}))
    if(!['probe','branch'].includes(key)||!limits||Object.entries(limits).some(([k,v])=>!['maxMs','maxSearches','maxStates'].includes(k)||!Number.isSafeInteger(v)||v<1))
      issues.push('BUDGET 阶段名或预算无效 '+key);
  if(!positive(cfg.widthMil)||!positive(cfg.clearanceMil)||!name(cfg.evidence)||!Array.isArray(cfg.groups))
    missing.push('ROUTE_RULE 缺规划线宽、净距、依据或网络组');
  if(!Array.isArray(b.rats?.items)||b.rats.hasMore!==false||b.rats.total!==rats.length)missing.push('飞线缺测');
  const order=b.stack.layers.filter(l=>l.kind==='copper').map(l=>l.layerId);
  const used=new Map(),ids=new Set();
  for(const g of groups){
    if(!name(g?.id)||ids.has(g.id)||!array(g.nets).length||!array(g.layers).length||
       g.layers.some(l=>!layers.includes(l))||unique(g.layers).length!==g.layers.length||
       !Number.isInteger(g.maxVias)||g.maxVias<0){
      issues.push('GROUP_LAYER 组名、网络、层或换孔上限无效 '+g?.id);continue}
    ids.add(g.id);
    if((g.exclusive||g.box!=null)&&!boxOk(g.box))issues.push('CORRIDOR 范围无效 '+g.id);
    for(const n of g.nets){
      if(!name(n)||used.has(n))issues.push('GROUP_DUP 网络重复分配 '+n);
      used.set(n,g);
    }
    if(criticalGroup(s,g)){
      for(const id of g.layers){
        const ref=cfg.references?.[id];
        if(!Number.isInteger(ref))missing.push('REFERENCE '+g.id+' L'+id+' 缺相邻参考层');
        else if(Math.abs(order.indexOf(id)-order.indexOf(ref))!==1||
          !array(s.copperPlan).some(a=>a.layer===ref&&a.role==='reference'))
          issues.push('REFERENCE '+g.id+' L'+id+' 参考层无效');
      }
    }
  }
  if(cfg.groups?.some?.(g=>array(g?.layers).length>1)&&(!positive(cfg.via?.hole)||!positive(cfg.via?.diameter)||cfg.via.hole>=cfg.via.diameter||
      !array(cfg.viaKeepouts).length||!cfg.viaKeepouts.every(boxOk)||!name(cfg.maskEvidence)))missing.push('VIA_RULE 换层需登记孔径、外径、禁孔包络及开窗依据');
  for(const n of sig)if(!used.has(n))missing.push('GROUP_MISSING '+n);
  for(const pad of b.Pad){
    const g=used.get(pad.Net);
    if(g&&pad.Layer!==12&&!g.layers.includes(pad.Layer)&&rats.some(t=>t.net===pad.Net&&
       [t.start,t.end].some(p=>at(pad,p.x,p.y))))
      issues.push('GROUP_LAYER '+pad.Net+' 未分配焊盘接入层 '+pad.Layer);
  }
  for(const ns of paired(s)){
    const active=ns.filter(n=>used.has(n)||sig.includes(n)||b.Line.some(l=>l.Net===n));
    if(active.some(n=>!used.has(n)))missing.push('GROUP_MISSING 高速对或组 '+active.join(','));
    if(unique(active.map(n=>used.get(n)?.id)).length>1)issues.push('GROUP_SPLIT 高速对或组分散 '+active.join(','));
  }
  for(const n of used.keys()){
    const mate=n.endsWith('_P')?n.slice(0,-2)+'_N':null;
    if(mate&&used.has(mate)&&used.get(mate)!==used.get(n))issues.push('GROUP_SPLIT 差分组分散 '+n);
  }
  const count=new Map();
  for(const v of b.Via)count.set(v.Net,(count.get(v.Net)??0)+1);
  for(const [n,g] of used)if((count.get(n)??0)>g.maxVias)issues.push('VIA_BUDGET '+n+' 超过该网总预算');
  for(const l of [...b.Line,...array(b.Arc)]){
    const g=used.get(l.Net);
    if(g&&!g.layers.includes(l.Layer))issues.push('GROUP_LAYER '+l.Net+' 已在未分配层 '+l.Layer);
    for(const z of groups)if(z?.exclusive&&boxOk(z.box)&&l.Layer===z.layers?.[0]&&!array(z.nets).includes(l.Net)){
      if(l.ArcAngle!=null)missing.push('CORRIDOR 弧线占用需复核 '+l.id);
      else if(crosses([l.StartX,l.StartY],[l.EndX,l.EndY],grow(z.box,l.LineWidth/2)))issues.push('CORRIDOR '+l.id+' 侵入 '+z.id);
    }
  }
  for(const z of groups)if(z?.exclusive&&boxOk(z.box))for(const v of b.Via)
    if(!array(z.nets).includes(v.Net)&&crosses([v.X,v.Y],[v.X,v.Y],grow(z.box,v.Diameter/2)))issues.push('CORRIDOR '+v.id+' 占用 '+z.id);
  if(issues.length||!checkEscape)return report();
  const fan=fanout(b,s,layers);
  missing.push(...fan.missing);
  if(fan.blocked.length)warnings.push('BGA_EXIT '+fan.blocked.length+' 个焊盘未找到简单出口，需局部试算或明确复核');
  return report(fan);
}

export function draftRouting(b,s,summary){
  const cfg=structuredClone(s.routingPlan??{}),order=b.stack.layers.filter(a=>a.kind==='copper').map(a=>a.layerId);
  cfg.groups??=[];cfg.references??={};cfg.widthMil??=null;cfg.clearanceMil??=null;cfg.evidence??='';
  for(const id of summary.layers){
    const adjacent=array(s.copperPlan).filter(p=>p.role==='reference'&&Math.abs(order.indexOf(id)-order.indexOf(p.layer))===1);
    if(adjacent.length===1)cfg.references[id]??=adjacent[0].layer;
  }
  for(const a of summary.assignments){
    if(a.mode!=='proposal')continue;
    const nets=a.nets.filter(n=>!ruleFor(s,n));
    if(!nets.length)continue;
    const access=unique(b.Pad.filter(p=>nets.includes(p.Net)&&summary.layers.includes(p.Layer)).map(p=>p.Layer));
    cfg.groups.push({id:a.id,nets,layers:unique([a.primary,...access]),critical:nets.some(isFast),maxVias:null});
  }
  return {...s,routingPlan:cfg};
}
