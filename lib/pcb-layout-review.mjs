import {placementReview} from './placement-review.mjs';
// Geometric ranking only. Never use a straight-line distance as routed delay.
const refOf=(c,p)=>c.Designator+'.'+p.PadNumber;
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const mm=d=>+(d*.0254).toFixed(3);
const turn=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
const crosses=([a,b],[c,d])=>turn(a,b,c)*turn(a,b,d)<0&&turn(c,d,a)*turn(c,d,b)<0;
const ok=s=>typeof s==='string'&&s.trim().length>0;
export function layoutReview(b,s){
  const missing=[],issues=[],warnings=[],byNet=new Map(),parts=b.Component??[],byId=new Map(b.Pad?.map(p=>[p.id,p]));
  const modules=s.quality?.modules??[],review=s.layoutReview??{};
  const dense=new Set(review.denseRefs??[]);
  const high=parts.filter(c=>dense.has(c.Designator)||/(?:BGA|CSP|LGA)/i.test(c.Footprint?.name??'')||
    /^(?:U|IC)\d/i.test(c.Designator)&&c.Pads?.length>=64);
  for(const ref of dense)if(!high.some(c=>c.Designator===ref))missing.push('密集器件未找到 '+ref);
  const byName=new Map(parts.map(c=>[c.Designator,c]));
  for(const c of parts)for(const raw of c.Pads??[]){
    const p=byId.get(c.id+raw.primitiveId);
    if(!p?.Net)continue;
    if(!byNet.has(p.Net))byNet.set(p.Net,[]);
    byNet.get(p.Net).push({c,p,id:refOf(c,p)});
  }
  const critical=[],dq=[];
  const explicit=new Set(review.dataNets??[]);
  for(const [net,ends] of byNet){
    if(/(?:^|_)DQ_?\d+$/i.test(net)||explicit.has(net)){
      if(ends.length===2)dq.push(ends);
      else missing.push('数据端点不唯一 '+net);
    }
    if(!/^(?:.*_)?(?:BT|BST|BOOT|SW|PH|FB|VREF|REFIN|REFOUT)\d*$/i.test(net))continue;
    const main=ends.find(e=>/^(U|IC)\d/i.test(e.c.Designator));
    if(!main)continue;
    for(const n of ends.filter(e=>e.c!==main.c)){
      const gapMm=mm(Math.hypot(main.p.X-n.p.X,main.p.Y-n.p.Y));
      critical.push({net,from:main.id,to:n.id,gapMm});
    }
  }
  for(const name of explicit)if(!byNet.has(name))missing.push('数据网名缺失 '+name);
  if((high.length||critical.length||dq.length||b.copperCount>2)&&!modules.some(m=>m.links?.length))
    missing.push('需 quality.modules 和实际关键脚对，不能仅凭无碰撞放行');
  for(const c of high)if(!modules.some(m=>m.refs?.includes(c.Designator)&&m.links?.some(l=>
    [l.from,l.to].some(id=>id?.startsWith(c.Designator+'.')))))missing.push('缺密集器件扇出与脚对 '+c.Designator);
  for(const row of critical){
    if(!modules.some(m=>m.links?.some(l=>l.from===row.from&&l.to===row.to||l.to===row.from&&l.from===row.to)))
      missing.push('缺关键脚对 '+row.net+' '+row.from+' → '+row.to);
  }
  if(critical.length&&!ok(review.powerEvidence))missing.push('缺关键电源、输入旁路、自举、反馈和回流核对依据 layoutReview.powerEvidence');
  if(high.length&&!ok(review.escapeEvidence))missing.push('缺密集器件出口与回流孔预留 layoutReview.escapeEvidence');
  const orientation=[];
  if(dq.length){
    const counts=new Map();
    for(const pair of dq)for(const e of pair)counts.set(e.c,(counts.get(e.c)??0)+1);
    const root=review.source?byName.get(review.source):[...counts].sort(([a,m],[b,n])=>n-m||b.Pads.length-a.Pads.length)[0]?.[0];
    if(!root||dq.some(pair=>pair.filter(e=>e.c===root).length!==1))
      missing.push('数据网络缺少唯一主控，检查 layoutReview.source 和 dataNets');
    else{
      const memories=[...counts.keys()].filter(c=>c!==root);
      const swap=memories.length===2&&!memories.some(c=>c.PrimitiveLock)&&memories[0].Pads.length===memories[1].Pads.length;
      for(const exchange of swap?[false,true]:[false])for(const rotate of root.PrimitiveLock?[0]:[0,90,180,270]){
        const point=({p,c})=>{
          const angle=(c===root?rotate:0)*Math.PI/180,x=p.X-c.X,y=p.Y-c.Y;
          const to=exchange&&c!==root?memories[1-memories.indexOf(c)]:c;
          return [to.X+x*Math.cos(angle)-y*Math.sin(angle),to.Y+x*Math.sin(angle)+y*Math.cos(angle)];
        };
        const segs=dq.map(pair=>pair.map(point)),ds=segs.map(([a,z])=>distance(a,z));
        const cross=segs.reduce((n,seg,i)=>n+segs.slice(0,i).filter(e=>crosses(e,seg)).length,0);
        orientation.push({source:root.Designator,rotate,swap:exchange?memories.map(c=>c.Designator):[],
          meanMm:mm(ds.reduce((a,v)=>a+v,0)/ds.length),maxMm:mm(Math.max(...ds)),crossings:cross});
      }
      if(orientation.some(m=>m.meanMm<orientation[0].meanMm&&m.crossings<orientation[0].crossings))
        warnings.push('存在距离及交叉均更低的几何候选，复查时钟、地址、端接、去耦、封装和机械边界');
    }
    if(!ok(review.orientationEvidence))missing.push('缺主控朝向与字节组取舍依据 layoutReview.orientationEvidence');
    if(!s.highSpeed?.groups?.length)missing.push('缺数据组时序预算 highSpeed.groups');
  }
  const comparison=placementReview(b,s);
  missing.push(...comparison.missing);
  return {comparison,missing,issues,warnings,orientation,critical:critical.sort((a,b)=>b.gapMm-a.gapMm),
    limits:'朝向仅为相对旋转与等脚数器件交换中心的几何试算，需复核真实封装、扇出和时序。'};
}
