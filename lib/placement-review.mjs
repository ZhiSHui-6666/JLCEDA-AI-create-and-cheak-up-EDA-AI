import {digest} from './stack-goal.mjs';
import {systemReview,projectProfile} from './design-audit.mjs';
const mm=n=>+(n*.0254).toFixed(3);
const mean=a=>a.length?mm(a.reduce((x,y)=>x+y,0)/a.length):null;
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const turn=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
const crosses=([a,b],[c,d])=>turn(a,b,c)*turn(a,b,d)<0&&turn(c,d,a)*turn(c,d,b)<0;
function stats(rows){
  const lens=rows.map(({line})=>dist(...line));
  let crossings=0;
  for(let i=0;i<rows.length;i++)for(let j=0;j<i;j++)if(crosses(rows[i].line,rows[j].line))crossings++;
  return {count:lens.length,meanMm:mean(lens),crossings};
}
const name=p=>p.c.Designator;
const coord=({p})=>[p.X,p.Y];
const label=v=>name(v)+'.'+v.p.PadNumber;
const text=x=>typeof x==='string'&&x.trim();
export function placementReview(b,s={}){
  const missing=[],warnings=[],nets=new Map(),pins={},parts={},pads=new Map(b.Pad.map(p=>[p.id,p]));
  const review=s.layoutReview??{},modules=s.quality?.modules??[],links=modules.flatMap(m=>m.links??[]);
  const rows=k=>b[k]?.map(digest).sort();
  const dimensionKey=digest([b.target,b.stack,b.copperCount,b.rules,rows('Polyline'),rows('Component'),rows('Pad')]);
  for(const c of b.Component){
    parts[c.Designator]={manufacturerId:c.ManufacturerId};
    for(const raw of c.Pads??[]){
      const p=pads.get(c.id+raw.primitiveId);
      if(!p)continue;
      const item={p,c};pins[label(item)]=p.Net||null;
      if(!p.Net)continue;
      if(!nets.has(p.Net))nets.set(p.Net,[]);
      nets.get(p.Net).push(item);
    }
  }
  const system=systemReview(pins,projectProfile(),parts);
  const ddr=[...nets].filter(([net])=>/^DDR(?:[2345L]*)?_/i.test(net));
  const dqs=ddr.filter(([n,v])=>/_DQ_?\d+$/i.test(n)&&v.length===2);
  const dense=dqs.length>=8;
  if(system.zynq||system.groups.length)missing.push(...system.issues,...system.pending);
  const caps=[];
  if(system.zynq||dense){
    if(dimensionKey!==review.placementKey)missing.push('PLACEMENT_KEY 需当前版次的候选比较、端接和出口复核');
    if(!links.some(l=>!l.measureOnly&&l.maxMm>0&&Number.isFinite(l.maxMm)))missing.push('MEASURE_ONLY 关键脚距缺技术限值');
    for(const {net,loads,caps:capRefs} of system.power){
      const ends=nets.get(net);
      for(const ref of loads){
        if(!/^XC7Z|^W25Q|^MT4/i.test(parts[ref]?.manufacturerId)&&!review.decoupling?.[ref])continue;
        const rule=review.decoupling?.[ref]?.[net];
        const from=ends.filter(p=>name(p)===ref),to=ends.filter(p=>capRefs.includes(name(p)));
        const pairs=from.flatMap(a=>to.map(z=>({from:label(a),to:label(z),cap:name(z),gapMm:mm(dist(coord(a),coord(z)))})))
          .sort((a,z)=>a.gapMm-z.gapMm);
        const selected=pairs.find(p=>p.cap===rule?.cap);
        caps.push({ref,net,nearest:pairs[0]??null,selected});
        if(!selected||!text(rule.evidence)||!Number.isFinite(rule.maxMm)||rule.maxMm<=0)
          missing.push('DECOUPLING '+ref+' '+net+' 需指定近端电容和技术依据');
        else if(selected.gapMm>rule.maxMm)missing.push('DECOUPLING_SPAN '+ref+' '+net+' '+selected.gapMm+' mm');
      }
    }
  }
  const rats=b.rats?.items?.filter(r=>/^DDR[2345L]*_/i.test(r.net))??[];
  const ratMm=b.rats?.hasMore===false&&b.rats.total===b.rats.items.length?
    mm(rats.reduce((v,r)=>v+Math.hypot(r.end.x-r.start.x,r.end.y-r.start.y),0)):null;
  const hpwlMm=mm(ddr.reduce((n,[,ends])=>n+['X','Y'].reduce((v,k)=>{
    const a=ends.map(p=>p.p[k]);return v+Math.max(...a)-Math.min(...a);
  },0),0));
  const base={dimensionKey,missing,warnings,caps,system,ratMm,ratCount:rats.length,hpwlMm,pairs:[]};
  if(!dense)return base;
  const all=[...new Set(dqs.flatMap(([,v])=>v.map(e=>e.c)))];
  const root=review.source?all.find(c=>c.Designator===review.source):all.sort((a,z)=>z.Pads.length-a.Pads.length)[0];
  if(!root||dqs.some(([,v])=>!v.some(e=>e.c===root))){missing.push('DDR_SOURCE 先核对控制器');return base}
  const angles=c=>c.PrimitiveLock?[0]:[0,90,180,270];
  const seen=new Set();
  for(const memory of all.filter(c=>c!==root)){
    const pairs=[],terms=[],trials=[];
    for(const [net,ends] of ddr){
      const a=ends.find(p=>p.c===root),z=ends.find(p=>p.c===memory);
      if(!a||!z)continue;
      pairs.push({net,a,z});
      for(const p of ends.filter(p=>/^R\d+/i.test(name(p)))){
        if(ends.some(v=>v.c!==memory&&v.c!==root&&all.includes(v.c))){
          const end=review.terminationEnd?.[net];
          if(!end){missing.push('TERMINATION_END '+net+' 按实际拓扑指定末端');continue}
          if(end!==memory.Designator)continue;
        }
        terms.push({net,a:z,z:p});
        seen.add(name(p));
        const link=links.find(l=>[l.from,l.to].includes(label(z))&&[l.from,l.to].includes(label(p)));
        if(!link||link.measureOnly||!Number.isFinite(link.maxMm)||link.maxMm<=0)
          missing.push('TERMINATION_LIMIT '+net+' '+label(z)+' → '+label(p));
      }
    }
    if(!pairs.length)continue;
    for(const sourceDeg of angles(root))for(const memoryDeg of angles(memory)){
      const point=({c,p})=>{
        let x=p.X-c.X,y=p.Y-c.Y;
        for(let k=0;k<(c===root?sourceDeg:c===memory?memoryDeg:0);k+=90)[x,y]=[-y,x];
        return [c.X+x,c.Y+y];
      };
      const paths=pairs.map(({net,a,z})=>({net,line:[point(a),point(z)]}));
      const endMm=rows=>mean(rows.map(({a,z})=>dist(point(a),point(z))));
      const bytes={};
      for(const p of paths){
        const m=p.net.match(/_(DQ|DQS|DM)_?(\d+)/i);
        if(m)(bytes[Math.floor(+m[2]/(m[1].toUpperCase()==='DQ'?8:1))]??=[]).push(p);
      }
      const values={sourceDeg,memoryDeg,all:stats(paths),dq:stats(paths.filter(p=>/_DQ_?\d+$/i.test(p.net))),
        bytes:Object.fromEntries(Object.entries(bytes).map(([k,v])=>[k,stats(v)])),
        address:stats(paths.filter(p=>!/_D[QM]/i.test(p.net))),terminationMm:endMm(terms),
        clockEndMm:endMm(terms.filter(t=>/_CK_[NP]$/i.test(t.net)))};
      trials.push(values);
    }
    const metrics=t=>[t.all.crossings,t.all.meanMm,t.dq.crossings,t.dq.meanMm,t.address.crossings,
      t.clockEndMm??0,t.terminationMm??0,...Object.values(t.bytes).flatMap(v=>[v.crossings,v.meanMm])];
    const dominates=(a,z)=>metrics(a).every((v,i)=>v<=metrics(z)[i])&&metrics(a).some((v,i)=>v<metrics(z)[i]);
    const shortlist=trials.filter(t=>!trials.some(v=>dominates(v,t))).map(t=>[t.sourceDeg,t.memoryDeg]);
    base.pairs.push({source:root.Designator,memory:memory.Designator,terms:terms.length,current:trials[0],shortlist,trials});
  }
  base.uncovered=[...seen].filter(ref=>!modules.some(m=>m.refs?.includes(ref)));
  if(base.uncovered.length)missing.push('TERMINATION_REFS '+base.uncovered.join(','));
  base.limits='仅为当前中心的相对旋转和几何比较。多片须统一主控朝向，按真实候选再跑通道、扇出、参考面、solve、ready。';
  return base;
}
export function comparePlacements(boards,decision){
  if(!boards.length||!boards[0].target?.projectId||!boards[0].target.documentId||
    boards.some(b=>b.unit!=='mil'||b.target?.projectId!==boards[0].target.projectId||b.target?.documentId!==boards[0].target.documentId))
    throw Error('SCOPE-BLOCKED 只比较同一 PCB 的 mil 快照');
  const reports=boards.map(b=>placementReview(b,decision)),first=reports[0];
  const identity=b=>digest(b.Pad.filter(p=>/^DDR[2345L]*_/i.test(p.Net)).map(p=>[p.id,p.Net,p.PadNumber]).sort());
  const ref=identity(boards[0]);
  const changes=reports.slice(1).map((r,i)=>{
    if(ref!==identity(boards[i+1]))return {status:'NETS_CHANGED'};
    const ratio=(a,z)=>a>0&&Number.isFinite(z)?+(100*(z/a-1)).toFixed(2):null;
    const ratPct=first.ratCount===r.ratCount?ratio(first.ratMm,r.ratMm):null;
    const hpwlPct=ratio(first.hpwlMm,r.hpwlMm);
    const clocks=first.pairs.map(p=>({memory:p.memory,pct:ratio(p.current.clockEndMm,r.pairs.find(t=>t.memory===p.memory)?.current.clockEndMm)}));
    return {ratPct,hpwlPct,clocks,review:ratPct>0||hpwlPct>0||clocks.some(c=>c.pct>0)};
  });
  return {status:'DIAGNOSTIC_ONLY',changes,reports};
}
