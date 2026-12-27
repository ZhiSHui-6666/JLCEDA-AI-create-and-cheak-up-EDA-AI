import {checkBoardEdge} from './pcb-outline.mjs';
import {classifyQuality} from './policy.mjs';
// Geometry in mil on input, measured distances in mm in reports.
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {layoutReview} from './pcb-layout-review.mjs';
import {checkDevices} from './pcb-device.mjs';

const mm=n=>+(n*.0254).toFixed(5);
const text=v=>typeof v==='string'&&!!v.trim();
const finite=Number.isFinite;
const dist=(a,b)=>Math.hypot(a.X-b.X,a.Y-b.Y);
const pos=p=>[mm(p.X),mm(p.Y)];
const knownFields=(obj,names)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).every(k=>names.includes(k));
const hash=data=>createHash('sha256').update(JSON.stringify(data)).digest('hex');
export function boardKey(b){
  const rows=k=>b[k]?.map(p=>JSON.stringify(p)).sort();
  return hash([b.target,b.sessionId,b.unit,b.stack,b.rules,b.copperCount,
    ...['Component','Pad','Via','Line','Arc','Polyline','Pour','Poured','Fill','layerList'].map(rows)]);
}
export function bindEvidence(b,data){
  const key=boardKey(b);
  return {key,digest:hash([key,data]),data};
}

// Signed distance to a rotated rectangle, capsule or circle. No pin-center tolerance.
export function padGap(p,v){
  const [kind,w,h,r]=p.Pad??[];
  if(kind==='POLYGON'&&Array.isArray(w)&&[v.X,v.Y,p.X,p.Y].every(finite)){
    const nums=w.filter(k=>k!=='L');
    if(nums.length<8||nums.length%2||!nums.every(finite)||nums[0]!==nums.at(-2)||nums[1]!==nums.at(-1))return null;
    let inside=false,d=Infinity;
    for(let i=2;i<nums.length;i+=2){
      const x=nums[i-2],y=nums[i-1],u=nums[i],z=nums[i+1],dx=u-x,dy=z-y;
      const t=Math.min(1,Math.max(0,((v.X-x)*dx+(v.Y-y)*dy)/(dx*dx+dy*dy||1)));
      d=Math.min(d,Math.hypot(x+t*dx-v.X,y+t*dy-v.Y));
      if((y>v.Y)!==(z>v.Y)&&v.X<x+(v.Y-y)*dx/dy)inside=!inside;
    }
    return inside?-d:d;
  }
  if(![p.X,p.Y,p.Rotation,w,h,v.X,v.Y].every(finite)||w<=0||h<=0)return null;
  if(!(kind==='RECT'&&(r==null||r===0)||kind==='OVAL'||kind==='ELLIPSE'&&w===h))return null;
  const a=p.Rotation*Math.PI/180,x=v.X-p.X,y=v.Y-p.Y;
  const radius=kind==='RECT'?0:Math.min(w,h)/2;
  const u=Math.abs(x*Math.cos(a)+y*Math.sin(a))-w/2+radius;
  const t=Math.abs(y*Math.cos(a)-x*Math.sin(a))-h/2+radius;
  return Math.hypot(Math.max(0,u),Math.max(0,t))+Math.min(0,Math.max(u,t))-radius;
}

// A project record is a proposal. Its digest must be confirmed independently
// by the operator in the launching environment, never read from the proposal.
function viaApproval(b,e,v,p,fact){
  const digest=hash(['via-review-v1',b.target.projectId,b.target.documentId,v.id,p.id,v.Net,
    v.X,v.Y,v.Diameter,v.HoleDiameter,v.ViaType,p.X,p.Y,p.Rotation,p.Layer,p.Pad,
    fact.native,fact.paste,fact.maskGapMm,e.process,e.evidence,e.reviewer,e.stencil]);
  const ready=[e.process,e.evidence,e.reviewer,e.stencil].every(s=>text(s)&&
    !/待确认|待核|交板厂确认|pending|^TODO$|^TBD$/i.test(s))&&fact.paste!==null;
  const pins=(process.env.CLI_EDA_VIA_APPROVALS??'').toLowerCase().split(/[\s,]+/);
  return {digest,ready,accepted:ready&&pins.includes(digest)};
}

function measureVias(b,q,r,owners,assembly){
  const exceptions=q.viaExceptions??[],used=new Set();
  if(!Array.isArray(exceptions))throw Error('viaExceptions 需为数组');
  const seen=new Set();
  const paste=assembly?.pasteChecked?new Set(assembly.pasteVias):null;
  for(const p of b.Pad){
    if(!text(p.id)||!owners.has(p.id)||padGap(p,p)===null)r.missing.push('焊盘身份或几何不完整 '+p.id);
  }
  for(const v of b.Via){
    if(!text(v.id)||seen.has(v.id)||![v.X,v.Y,v.HoleDiameter,v.Diameter].every(finite)||
       !(v.Diameter>v.HoleDiameter&&v.HoleDiameter>0)){
      r.missing.push('过孔 ID、孔径或位置缺测 '+v.id);continue;
    }
    seen.add(v.id);
    const row={id:v.id,net:v.Net,atMm:pos(v),paste:paste?.has(v.id)??null,hits:[]};
    const owner=owners.get(v.id);
    for(const p of b.Pad){
      const d=padGap(p,v);
      if(d===null)continue;
      const pad=owners.get(p.id),n=pad?.ref+'.'+p.PadNumber;
      const hole=d-(assembly?.nativeHoleMil?.[v.id]??v.HoleDiameter)/2,ring=d-v.Diameter/2;
      const info=assembly?.openings?.[v.id]?.[p.id];
      const type=d<=1e-8?'inside':hole<=1e-8?'cut':info?.maskGapMm<=0?'mask':ring<=1e-8?'ring':null;
      if(!type)continue;
      const native=!!owner&&owner===pad&&assembly?.native?.includes(v.id);
      const fact={pad:n,padId:p.id,type,native:!!native,holeGapMm:mm(hole),ringGapMm:mm(ring),...info,paste:row.paste};
      row.hits.push(fact);
      const item={via:v.id,net:v.Net,pad:n,atMm:row.atMm};
      if(!text(v.Net)||p.Net!==v.Net||p.Layer===12||p.Hole){
        r.issues.push({code:'VIA_PAD_CONFLICT',...item});continue;
      }
      if(type==='ring'){
        r.warnings.push({code:'VIA_RING_ONLY',...item});continue;
      }
      const exception=exceptions.find(e=>e?.viaId===v.id&&e.padId===p.id&&e.projectId===b.target.projectId&&
        e.documentId===b.target.documentId&&e.net===v.Net&&e.xMil===v.X&&e.yMil===v.Y&&
        e.holeMil===v.HoleDiameter&&e.diameterMil===v.Diameter&&e.approved===true&&text(e.process)&&text(e.evidence));
      if(exception){
        used.add(exception);
        const check=viaApproval(b,exception,v,p,fact);
        fact.reviewed=check.accepted;
        if(check.accepted){
          r.warnings.push({code:'VIA_PROCESS_REVIEW',...item,evidence:exception.evidence});continue;
        }
        r.warnings.push({code:'VIA_APPROVAL_PENDING',...item,approval:check});
        if(!r.partial||!native)r.missing.push('过孔工艺缺少独立确认 '+n+' '+v.id);
      }
      if(native){
        r.warnings.push({code:'FOOTPRINT_VIA',...item});
        if(!r.partial&&!exception)r.missing.push('封装孔待核实用途、钢网与工艺 '+n+' '+v.id);
      }else{
        r.issues.push({code:'VIA_'+type.toUpperCase(),...item});
      }
    }
    // A stencil opening may be independent of all pad and mask flashes.
    if(row.paste&&!row.hits.some(h=>h.type!=='ring'))
      r.issues.push({code:'VIA_PASTE',via:v.id,net:v.Net,atMm:row.atMm});
    r.vias.push(row);
  }
  if(used.size!==exceptions.length)r.missing.push('存在未匹配、重复或证据不完整的过孔例外');
  r.viaCounts={total:r.vias.length};
  for(const t of ['inside','cut','mask','ring','native']){
    r.viaCounts[t]=r.vias.filter(v=>v.hits.some(h=>t==='native'?h.native:!h.native&&h.type===t)).length;
  }
  r.viaCounts.clear=paste?r.vias.filter(v=>!v.hits.length&&!v.paste).length:null;
  r.viaCounts.paste=paste?r.vias.filter(v=>v.paste&&!v.hits.some(h=>h.native)).length:null;
}

function reviewRouting(b,q,r,owners){
  const nets=new Map(),parts=new Map(b.Component.map(c=>[c.Designator,c]));
  const pinMap=new Map();
  function net(name){
    if(!nets.has(name))nets.set(name,{name,pins:[],length:0,segments:0,arcs:0,vias:0,layers:{}});
    return nets.get(name);
  }
  for(const p of b.Pad){
    const key=owners.get(p.id)?.ref+'.'+p.PadNumber;
    if(pinMap.has(key))pinMap.set(key,null);else pinMap.set(key,p);
    if(p.Net)net(p.Net).pins.push(p);
  }
  for(const l of b.Line)if(l.Net){
    const n=net(l.Net),len=Math.hypot(l.StartX-l.EndX,l.StartY-l.EndY);
    if(!finite(len)){r.missing.push('走线端点缺测 '+l.id);continue}
    n.length+=len;n.segments++;n.layers[l.Layer]=(n.layers[l.Layer]??0)+len;
  }
  for(const a of b.Arc)if(a.Net)net(a.Net).arcs++;
  for(const v of b.Via)if(v.Net)net(v.Net).vias++;
  for(const n of nets.values()){
    const pins=n.pins,span=pins.length===2?dist(...pins):0;
    const m={net:n.name,pins:pins.length,tracks:n.segments,arcs:n.arcs,vias:n.vias,
      straightMm:mm(n.length),layerMm:Object.fromEntries(Object.entries(n.layers).map(([k,v])=>[k,mm(v)]))};
    if(span)m.pinDistanceMm=mm(span);
    if(span&&n.segments&&!n.arcs)m.ratio=+(n.length/span).toFixed(2);
    r.nets.push(m);
    if(n.vias>=4||span&&n.vias>=2&&pins[0].Layer===pins[1].Layer&&pins[0].Layer!==12)
      r.warnings.push({code:'REVIEW_VIAS',net:n.name,vias:n.vias});
    if(m.ratio>1.6)r.warnings.push({code:'REVIEW_DETOUR',net:n.name,ratio:m.ratio});
    if(n.arcs)r.warnings.push({code:'ARC_LENGTH_EXCLUDED',net:n.name});
  }
  for(const [name,limit] of Object.entries(q.nets??{})){
    const m=r.nets.find(x=>x.net===name);
    if(!m){r.missing.push('关键网络缺失 '+name);continue}
    if(!knownFields(limit,['maxVias','maxLengthMm','evidence'])||!text(limit.evidence)||
       !(limit.maxVias!=null||limit.maxLengthMm!=null)){
      r.missing.push('网络限制字段有误或缺值、依据 '+name);continue;
    }
    if(limit.maxVias!=null){
      if(!Number.isInteger(limit.maxVias)||limit.maxVias<0)r.missing.push('换层预算无效 '+name);
      else if(m.vias>limit.maxVias)r.issues.push({code:'VIA_BUDGET',net:name,actual:m.vias,max:limit.maxVias});
    }
    if(limit.maxLengthMm!=null){
      if(!finite(limit.maxLengthMm)||limit.maxLengthMm<=0||m.arcs)r.missing.push('无法核实总线长限制 '+name);
      else if(m.straightMm>limit.maxLengthMm)r.issues.push({code:'LENGTH_BUDGET',net:name,actual:m.straightMm,max:limit.maxLengthMm});
    }
  }
  const boxes=r.assembly?.boxesMm;
  if(boxes){
    // These bands ignore holes and keepouts. Never treat them as guaranteed free area.
    const gaps=[];
    for(const axis of [0,1]){
      let end=-Infinity;
      for(const box of Object.values(boxes).sort((a,b)=>a[axis]-b[axis])){
        if(finite(end)&&box[axis]>end)gaps.push({axis:axis?'y':'x',from:end,to:box[axis],mm:+(box[axis]-end).toFixed(3)});
        end=Math.max(end,box[axis+2]);
      }
    }
    r.bands=gaps.sort((a,b)=>b.mm-a.mm).slice(0,5);
  }
  // Module envelopes use actual pad extents. They measure dispersion, not body clearance.
  for(const m of q.modules??[]){
    if(!knownFields(m,['name','refs','maxSizeMm','rotations','links','evidence'])||!text(m.name)||
       !Array.isArray(m.refs)||new Set(m.refs).size<2||m.refs.some(ref=>!parts.has(ref))||
       !Array.isArray(m.links??[])||Array.isArray(m.rotations)||typeof (m.rotations??{})!=='object'){
      r.missing.push('模块字段或位号有误 '+m?.name);continue;
    }
    const ps=b.Pad.filter(p=>m.refs.includes(owners.get(p.id)?.ref));
    if(!ps.length||new Set(ps.map(p=>owners.get(p.id).ref)).size!==new Set(m.refs).size){
      r.missing.push('模块焊盘不全 '+m.name);continue;
    }
    const extents=ps.map(p=>{
      const a=p.Rotation*Math.PI/180,c=Math.abs(Math.cos(a)),s=Math.abs(Math.sin(a)),[,w,h]=p.Pad;
      const dx=(w*c+h*s)/2,dy=(h*c+w*s)/2;
      return [p.X-dx,p.Y-dy,p.X+dx,p.Y+dy];
    });
    const box=[0,1,2,3].map(k=>(k<2?Math.min:Math.max)(...extents.map(b=>b[k])));
    const size=[mm(box[2]-box[0]),mm(box[3]-box[1])];
    if(!size.every(finite))r.missing.push('模块边界缺测 '+m.name);
    if(m.maxSizeMm!=null){
      if(!text(m.evidence)||!Array.isArray(m.maxSizeMm)||m.maxSizeMm.length!==2||m.maxSizeMm.some(x=>!finite(x)||x<=0))
        r.missing.push('模块范围限制缺值或依据 '+m.name);
      else if(size.some((x,i)=>x>m.maxSizeMm[i]))r.issues.push({code:'MODULE_SPAN',module:m.name,size,max:m.maxSizeMm});
    }
    const entry={name:m.name,sizeMm:size,boxMm:box.map(mm),links:[]};
    for(const [ref,angles] of Object.entries(m.rotations??{})){
      if(!m.refs.includes(ref)||!text(m.evidence)||!Array.isArray(angles)||!angles.length||!angles.every(finite))
        r.missing.push('朝向规则或依据不完整 '+ref);
      else if(!angles.some(deg=>Math.abs((parts.get(ref).Rotation-deg)%360)<1e-6))
        r.issues.push({code:'MODULE_ROTATION',ref,allowed:angles,actual:parts.get(ref).Rotation});
    }
    for(const link of m.links??[]){
      if(!knownFields(link,['from','to','evidence','measureOnly','maxMm'])){
        r.missing.push('未知关键脚对字段 '+m.name);continue;
      }
      const from=pinMap.get(link.from),to=pinMap.get(link.to);
      const measure=link.measureOnly===true;
      const validLimit=measure?!Object.hasOwn(link,'maxMm'):finite(link.maxMm)&&link.maxMm>0;
      if(!from||!to||![from,to].every(p=>m.refs.includes(owners.get(p.id)?.ref))||!text(from.Net)||from.Net!==to.Net||
         !text(link.evidence??m.evidence)||!validLimit||link.from===link.to){
        r.missing.push('关键脚对、网络、距离或依据不全 '+m.name);continue;
      }
      const d=mm(dist(from,to)),fact={from:link.from,to:link.to,net:from.Net,gapMm:d,
        ...(measure?{measureOnly:true}:{maxMm:link.maxMm})};
      entry.links.push(fact);
      if(!measure&&d>link.maxMm)r.issues.push({code:'PIN_SPAN',module:m.name,...fact});
    }
    if(!entry.links.length||entry.links.some(link=>link.measureOnly))
      r.warnings.push({code:'REVIEW_PIN_SPAN',module:m.name,detail:'关键脚距未全部设限，需复核紧凑度'});
    r.modules.push(entry);
  }
  if(!r.modules.length)r.warnings.push({code:'NO_MODULES',detail:'未给模块和关键脚对，仅列出网络指标，紧凑度待审'});
}

function readAssembly(b,q,r){
  const e=b.assembly;
  if(!e?.data||boardKey(b)!==e.key||hash([e.key,e.data])!==e.digest){
    r.missing.push('缺少同一版装配证据或内容已变更，重新运行 pcb-snapshot --assembly');return;
  }
  const script=fileURLToPath(new URL('./pcb_assembly.py',import.meta.url));
  const {assembly,...board}=b;
  const proc=spawnSync(process.env.CLI_EDA_PYTHON||'python',['-I','-B','-X','utf8',script],{
    encoding:'utf8',input:JSON.stringify({board,data:e.data,gapMm:q.minGapMm??0,modelOrigins:q.modelOrigins}),
    timeout:120000,maxBuffer:32*1024*1024,windowsHide:true});
  if(proc.status!==0){r.missing.push('装配分析失败 '+(proc.error?.message??proc.stderr.slice(-260)));return}
  const a=JSON.parse(proc.stdout);
  r.missing.push(...a.missing);
  for(const clash of a.contacts)r.issues.push({code:'BODY_CLASH',...clash});
  for(const near of a.close){
    if(near.gapMm<=0||near.gapMm<q.minGapMm)r.issues.push({code:'BODY_GAP',...near});
    else r.warnings.push({code:'REVIEW_GAP',...near});
  }
  for(const pair of a.maskPairs)r.issues.push({code:'SILK_OPENING',...pair});
  for(const pair of a.inkPairs)r.issues.push({code:'SILK_COLLISION',...pair});
  const {openings,...summary}=a;
  r.assembly=summary;
  return a;
}

export function reviewQuality(b,decision={},partial=false){
  const r={partial,issues:[],warnings:[],missing:[],vias:[],modules:[],nets:[]};
  try{
    if(b.unit!=='mil'||!b.Component?.length||!b.Pad?.length||
      !['Via','Line','Arc','Pad','Component'].every(k=>Array.isArray(b[k])))throw Error('缺少 mil 单位、封装、焊盘、过孔或走线');
    const q=decision.quality??{}, owners=new Map(),refs=new Set();
    if(typeof q!=='object'||Array.isArray(q)||q.nets!=null&&(typeof q.nets!=='object'||Array.isArray(q.nets))||
      !Array.isArray(q.modules??[])||Object.keys(q).some(k=>!['modules','minGapMm','gapEvidence','nets','viaExceptions','capacitors','modelOrigins'].includes(k)))
      throw Error('quality 字段不支持或格式有误');
    if(q.minGapMm!=null&&(!finite(q.minGapMm)||q.minGapMm<0||!text(q.gapEvidence)))
      r.missing.push('装配净距限制无效或缺少 gapEvidence');
    for(const c of b.Component){
      const owner={ref:c.Designator};
      if(!text(c.id)||!text(owner.ref)||refs.has(owner.ref)||![c.X,c.Y,c.Rotation].every(finite))
        r.missing.push('位号重复或坐标缺失 '+owner.ref);
      refs.add(owner.ref);
      for(const pad of c.Pads??[]){
        const key=c.id+pad.primitiveId;
        if(owners.has(key))r.missing.push('焊盘归属不唯一 '+key);
        owners.set(key,owner);
      }
    }
    const edge=checkBoardEdge(b);
    r.issues.push(...edge.issues);
    if(edge.complex)r.warnings.push({code:'OUTLINE_REVIEW',detail:'复杂板框需另查加工边界'});
    checkDevices(b,q,r,owners);
    let a;
    try{a=readAssembly(b,q,r)}catch(e){r.missing.push('装配证据解析失败 '+e.message)}
    measureVias(b,q,r,owners,a);
    reviewRouting(b,q,r,owners);
    r.layout=layoutReview(b,decision);
    r.missing.push(...r.layout.missing);
    r.warnings.push(...r.layout.warnings.map(detail=>({code:'ORIENTATION_REVIEW',detail})));
  }catch(e){r.missing.push('装配与布线缺测 '+e.message)}
  return classifyQuality(r,b,decision,partial);
}
