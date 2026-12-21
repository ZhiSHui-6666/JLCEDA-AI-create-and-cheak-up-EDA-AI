import {coverage,compactFrames} from './sch-page.mjs';
import {finite,validBox,overlap,union,shift,textBox} from './sch-geometry.mjs';
import {constraints,contentBox,envelopes,frameLimits,grow,inset,partLimits,associate,verifyIdentity,sameFrame} from './sch-zones.mjs';

import {checkTopologyInput,pathTargets,branchTarget,moduleMetrics} from './sch-topology.mjs';
import {previewSignals} from './sch-local-router.mjs';
import {auditFlow} from './sch-flow.mjs';

const center=([a,b,c,d])=>[(a+c)/2,(b+d)/2];
const diff=([x,y],[a,b])=>[x-a,y-b];
const width=b=>b[2]-b[0],height=b=>b[3]-b[1];
const distance=(a,b)=>diff(a,b).reduce((v,n)=>v+Math.abs(n),0);
const positive=(n,min=0)=>Number.isFinite(n)&&n>=min;
const unique=a=>new Set(a).size===a.length;
const flat=d=>d.blocks.flatMap(b=>b.parts);
const text=x=>typeof x==='string'&&x.trim().length;
const roles=['input','core','output','feedback','supply','aux'];
const bounds=p=>envelopes(p,{label:0,part:0}).actual;
const placeBox=p=>shift(bounds(p),p.at);

function validate(d,placed){
  if(d.unit!=='10mil'||!validBox(d.area)||!Array.isArray(d.blocks)||!d.blocks.length) throw Error('需 10mil 可用图幅和功能分区');
  if(!positive(d.grid,1)||!positive(d.gap)||!positive(d.title)||!d.keepouts.every(validBox)) throw Error('网格、间距、标题或禁入区无效');
  if(d.signalNets!=null&&(!Array.isArray(d.signalNets)||!d.signalNets.every(text)))throw Error('signalNets 需要网络名数组');
  const fixed=d.blocks.some(b=>b.box!=null);
  if(!unique(d.blocks.map(b=>b.name))) throw Error('分区名重复');
  for(const b of d.blocks){
    if(!text(b.name)||!Array.isArray(b.parts)||!b.parts.length||((fixed||placed)&&!validBox(b.box)))
      throw Error('分区需名称和器件，固定框须逐区给出');
    checkTopologyInput(b);
    if(!unique(b.parts.map(p=>p.from).filter(Boolean))) throw Error('同区版式位号重复');
    for(const p of b.parts){
      if(!text(p.ref)||!validBox(p.body)||!Array.isArray(p.labels)||!p.labels.every(l=>text(l.text)&&validBox(l.box))||
         (p.pins&&!p.pins.every(q=>finite(q,2)))||!Number.isFinite(p.angle)||p.angle%90||
         (p.role&&!roles.includes(p.role))||((placed||p.locked||p.at!=null)&&!finite(p.at,2)))
        throw Error('检查位号、朝向、本体、标注、角色及坐标 '+p.ref);
      if(p.from&&!b.layout) throw Error('使用 from 时需指定版式 '+p.ref);
    }
  }
  const refs=flat(d).map(p=>p.ref);
  if(!unique(refs)) throw Error('位号重复，多单元请用独立键');
  if(!d.links.every(pair=>Array.isArray(pair)&&pair.length===2&&pair[0]!==pair[1]&&pair.every(k=>refs.includes(k))))
    throw Error('局部连接必须引用两个已知器件');
}
function input(data,placed){
  const copy=structuredClone(data);
  const d={grid:5,gap:10,links:[],...copy,...constraints(copy)};
  validate(d,placed);
  return d;
}

function inspect(d,patterns=[]){
  const modules=[],warnings=[];
  const issues=[],used=[],byRef=new Map();
  const add=(code,...refs)=>issues.push({code,refs});
  let area=0;
  for(const [i,b] of d.blocks.entries()){
    const module=moduleMetrics(b,d.title,patterns[i]);
    modules.push(module.metrics);issues.push(...module.issues);warnings.push(...module.warnings);
    issues.push(...frameLimits(b.box,b.name,d));
    const r=d.clearance;
    if(width(b.box)<width(textBox({text:b.name,x:0,y:0,size:13}))+2*r.label||d.title<r.label+13)
      add('标题无法放入预留区',b.name);
    for(const other of d.blocks.slice(0,i))if(overlap(b.box,other.box,r.frame))
      add(overlap(b.box,other.box)?'分区重叠':'分区共边或净距不足',b.name,other.name);
    const footprint=[];
    for(const p of b.parts){
      const box=placeBox(p);
      byRef.set(p.ref,p.at);
      issues.push(...partLimits(p,b.box,b.name,d));
      if(d.keepouts.some(q=>overlap(q,box))) add('器件侵入禁区',p.ref);
      for(const u of used) if(overlap(u.box,box,d.gap)) add('器件、引脚或标注净距不足',p.ref,u.ref);
      for(const [j,l] of p.labels.entries()){
        if(overlap(p.body,l.box)) add('文字压本体',p.ref,l.text);
        for(const t of p.labels.slice(0,j)) if(overlap(l.box,t.box)) add('同器件叠字',p.ref,l.text,t.text);
      }
      used.push({ref:p.ref,box});footprint.push(box);
    }
    const box=union(footprint);area+=width(box)*height(box);
  }
  let length=0,bends=0;
  for(const [a,b] of d.links){
    const [x,y]=diff(byRef.get(a),byRef.get(b));
    length+=Math.abs(x)+Math.abs(y);
    if(x&&y) bends++;
  }
  const page=coverage(d,d.blocks.map(b=>b.box));
  if(page.framePercent<75)warnings.push('框占可用版面 '+page.framePercent+'%，检查大块留白或说明单模块例外');
  return {issues,warnings,metrics:{length,bends,area:Math.round(area),modules,...page}};
}
export function checkLayout(data){return inspect(input(data,true))}

export function expectedLayout(data){
  const d=input(data.plan??data,true);
  if(d.origin?.missing?.length)throw Error('方案包含未补测的可见属性');
  const first=inspect(d).issues[0];
  if(first)throw Error('先修复作为基准的版式方案 '+first.code+' '+first.refs.join(' / '));
  return d;
}

// Map the current measured geometry back to the intended membership. Do not
// infer the intended block from where a misplaced part happens to be.
export function fromSnapshot(data,sheet,actualBoxes){
  const d=expectedLayout(data);
  verifyIdentity(sheet,d);
  if(sheet.missing?.length||!validBox([0,0,sheet.width,sheet.height])||
     d.area[0]<0||d.area[1]<0||d.area[2]>sheet.width||d.area[3]>sheet.height)
    throw Error('现场缺测或方案越出目标图幅');
  const {assignments,errors}=associate(sheet.parts,d.blocks);
  if(errors.length)throw Error(errors[0].code+' '+errors[0].refs.join(' / '));
  for(const {planned,measured} of assignments){
    if((planned.angle-measured.angle)%360||!!planned.mirror!==!!measured.mirror||
       (planned.locked&&distance(measured.at,planned.at)>.01))
      throw Error('姿态或锁定项有变化，先核对 '+planned.ref);
    Object.assign(planned,measured);
  }
  d.origin={target:sheet.target,sessionId:sheet.sessionId,captured:sheet.captured,wires:sheet.wires.length,missing:[]};
  const restore=d.blocks.filter(b=>!actualBoxes.some(q=>sameFrame(q,b.box))).map(b=>({name:b.name,box:b.box}));
  const unexpected=actualBoxes.filter(q=>!d.blocks.some(b=>sameFrame(q,b.box)));
  return {measured:d,frames:{restore,unexpected}};
}

function grids(d){
  if(d.blocks[0].box)return [d.blocks.map(b=>b.box)];
  const r=d.clearance,n=d.blocks.length,out=[],gap=r.frame;
  const safe=inset(d.area,r.page),[a,,,h]=safe;
  // The largest actual envelope sets a lower bound on each column and row.
  const minimum=d.blocks.map(b=>{
    const envelopesByPart=b.parts.map(p=>envelopes(p,r).reserved);
    return [Math.max(width(textBox({text:b.name,x:0,y:0,size:13}))+2*r.label,...envelopesByPart.map(width)),
      Math.max(...envelopesByPart.map(height))+d.title];
  });
  const allocate=(total,count,axis,slot)=>{
    const need=Array(count).fill(0);
    minimum.forEach((m,i)=>{need[slot(i)]=Math.max(need[slot(i)],m[axis])});
    const stretch=(total-(count-1)*gap-need.reduce((a,b)=>a+b,0))/count;
    return need.map(v=>v+stretch);
  };
  for(let cols=1;cols<=n;cols++){
    const rows=Math.ceil(n/cols),widths=allocate(width(safe),cols,0,i=>i%cols);
    const heights=allocate(height(safe),rows,1,i=>Math.floor(i/cols));
    const boxes=[];
    for(let i=0;i<n;i++){
      const col=i%cols,row=Math.floor(i/cols);
      const x=a+widths.slice(0,col).reduce((s,w)=>s+w+gap,0);
      const y=h-heights.slice(0,row).reduce((s,t)=>s+t+gap,0);
      const box=[x,y-heights[row],x+widths[col],y].map((v,j)=>j<2?Math.ceil(v):Math.floor(v));
      for(const keepout of d.keepouts){
        const q=grow(keepout,r.keepout);
        if(!overlap(box,q))continue;
        const options=[[box[0],box[1],q[0],box[3]],[q[2],box[1],box[2],box[3]],
          [box[0],q[3],box[2],box[3]],[box[0],box[1],box[2],q[1]]].filter(validBox);
        const fit=o=>width(o)>=minimum[i][0]&&height(o)>=minimum[i][1];
        if(options.length)box.splice(0,4,...options.sort((u,v)=>Number(fit(v))-Number(fit(u))||width(v)*height(v)-width(u)*height(u))[0]);
      }
      boxes.push(box);
    }
    if(boxes.every(validBox)){
      out.push(boxes);
      const expanded=compactFrames(d,boxes);
      if(String(expanded)!==String(boxes))out.push(expanded);
    }
  }
  // A too-small page is reported as an infeasible plan, never as a successful empty drawing.
  if(!out.length)out.push(d.blocks.map(()=>d.area));
  return out;
}

// Prefer a nearby legal grid intersection. Edges of occupied rectangles give useful detours even on large pages.
function nearest(target,p,region,used,d){
  const {actual:local,reserved}=envelopes(p,d.clearance);
  const g=d.grid,lo=[0,1].map(i=>Math.ceil((region[i]-reserved[i])/g)*g);
  const hi=[2,3].map(i=>Math.floor((region[i]-reserved[i])/g)*g);
  const origin=target.map((v,i)=>Math.min(hi[i],Math.max(lo[i],Math.round(v/g)*g)));
  const free=pt=>!used.some(b=>overlap(shift(local,pt),b,d.gap));
  if(free(origin))return origin;
  const axes=origin.map((v,i)=>{
    const pts=new Set([v,lo[i],hi[i]]);
    for(const b of used){
      pts.add(Math.floor((b[i]-d.gap-local[i+2])/g)*g);
      pts.add(Math.ceil((b[i+2]+d.gap-local[i])/g)*g);
    }
    return [...pts].filter(n=>n>=lo[i]&&n<=hi[i]).sort((a,b)=>Math.abs(a-v)-Math.abs(b-v));
  });
  let best,cost=Infinity;
  for(const x of axes[0]){
    if(Math.abs(x-origin[0])>=cost) break;
    for(const y of axes[1]){
      const delta=distance([x,y],origin);
      if(delta>=cost) break;
      if(free([x,y])){best=[x,y];cost=delta;break}
    }
  }
  return best??origin;
}

function targets(b,region,scale,pattern){
  const [x,y]=center(region),w=width(region),h=height(region);
  const mapped=b.parts.filter(p=>p.from).map(p=>pattern.get(p.from).pos);
  const [u,v]=mapped.length?center(union(mapped.map(p=>[...p,...p]))):[0,0];
  const result=new Map();
  const groups=new Map();
  for(const p of b.parts){
    if(p.from){
      const [a,c]=pattern.get(p.from).pos;
      result.set(p.ref,[x+(a-u)*scale,y+(c-v)*scale]);
    }else{
      const role=p.role??'aux';
      if(!groups.has(role))groups.set(role,[]);
      groups.get(role).push(p);
    }
  }
  for(const [role,list] of groups){
    const [dx,dy]=({input:[-.33,0],core:[0,0],output:[.33,0],supply:[0,.32],feedback:[0,-.32],aux:[0,-.26]})[role];
    const row=role==='feedback'||role==='supply'||role==='aux';
    list.forEach((p,i)=>{
      const offset=((i+.5)/list.length-.5)*.8;
      result.set(p.ref,[x+w*scale*(dx+(row?offset:0)),y+h*scale*(dy-(row?0:offset))]);
    });
  }
  return result;
}

export function preflight(d,intent){
  const {groups,parts,issues,missing}=previewSignals(d,intent);
  const warnings=[];
  if(!missing.length){
    const wires=groups.map((g,i)=>({id:'preview'+i,net:g.net,line:g.line}));
    const result=auditFlow({parts,wires,flags:[]},d,intent);
    issues.push(...result.issues);missing.push(...result.missing);
    warnings.push(...result.warnings);
  }
  return {groups,issues,missing,warnings};
}

export function planLayout(data,{lookup,only,intent}={}){
  const repair=only!==undefined,d=input(data,repair);
  const before=repair?inspect(d):null;
  if(repair&&intent){
    before.routing=preflight(d,intent);
    if(before.routing.missing.length)throw Error('信号试排缺测 '+JSON.stringify(before.routing.missing.slice(0,5)));
    before.issues.push(...before.routing.issues);
    before.warnings.push(...before.routing.warnings);
  }
  if(only==='auto'){
    const affected=new Set(before.issues.flatMap(issue=>issue.refs??[]));
    only=flat(d).filter(p=>!p.locked&&affected.has(p.ref)).map(p=>p.ref);
    if(!only.length)return {ok:!before.issues.length,plan:d,...before,moves:[],sources:[],scores:[],cost:0};
  }
  const allow=new Set(only);
  if(repair&&(!allow.size||[...allow].some(r=>!flat(d).some(p=>p.ref===r&&!p.locked))))
    throw Error('局部修复仅接受已知且未锁定的位号');
  const frozen=p=>p.locked||(repair&&!allow.has(p.ref));
  const patterns=[],sources=[],warnings=[];
  for(const b of d.blocks){
    if(!b.layout||repair){patterns.push(null);continue}
    const {card,page}=lookup(b.layout);
    const pattern=new Map(page.parts.map(p=>[p.key,p]));
    if(!b.parts.some(p=>p.from)) throw Error('参考版式须显式映射 from');
    for(const p of b.parts.filter(p=>p.from)){
      const src=pattern.get(p.from);
      if(!src||src.identityConflict) throw Error('来源位号不存在或身份冲突 '+p.from);
      if(src.angle!==p.angle||!!src.mirror!==!!p.mirror) warnings.push(p.ref+' 朝向与样本不同，按目标引脚复核');
    }
    sources.push({block:b.name,id:card.id,title:card.title,content:card.content});
    patterns.push(pattern);
  }
  const candidates=[];
  for(const boxes of grids(d)) for(const scale of repair?[1]:[1,.8,1.2]){
    const next=structuredClone(d);
    let drift=0;
    for(const [i,b] of next.blocks.entries()){
      b.box=boxes[i];
      const region=contentBox(b.box,d.title);
      const goals=repair?new Map(b.parts.map(p=>[p.ref,p.at])):targets(b,region,scale,patterns[i]);
      if(!repair||before.issues.some(e=>e.code.includes('主链次序')&&e.refs.some(r=>b.mainPath?.includes(r))))
        pathTargets(b,region,scale,goals,next,intent);
      const used=b.parts.filter(frozen).map(placeBox);
      const priority=p=>p.near?3:b.mainPath?.includes(p.ref)?0:p.role==='core'?1:2;
      const size=p=>width(bounds(p))*height(bounds(p));
      for(const p of b.parts.filter(p=>!frozen(p)).sort((a,b)=>priority(a)-priority(b)||size(b)-size(a))){
        const goal=p.near?branchTarget(p,b,next,intent,scale):goals.get(p.ref);
        p.at=nearest(goal,p,region,used,next);
        used.push(placeBox(p));drift+=distance(goal,p.at);
      }
    }
    const {issues,metrics,warnings:notes}=inspect(next,patterns);
    let routing;
    if(intent){
      routing=preflight(next,intent);
      if(routing.missing.length)throw Error('信号试排缺测 '+JSON.stringify(routing.missing.slice(0,5)));
      issues.push(...routing.issues);
      metrics.signalCost=routing.groups.reduce((n,g)=>n+g.cost,0);
    }
    metrics.displacement=Math.round(drift);
    const empty=repair?0:Math.max(0,85-metrics.framePercent)*16;
    const cost=Math.round(empty+metrics.length+metrics.bends*25+metrics.area/1000+drift*3+Math.abs(1-scale)*500+(metrics.signalCost??0));
    candidates.push({plan:next,issues,metrics,cost,scale,notes,routing});
  }
  if(!candidates.length)throw Error('图幅无法分区');
  if(repair)candidates.unshift({plan:d,...before,cost:0,scale:1});
  candidates.sort((a,b)=>a.issues.length-b.issues.length||a.cost-b.cost);
  const best=candidates[0],previous=new Map(flat(d).map(p=>[p.ref,p.at]));
  const moves=flat(best.plan).filter(p=>!previous.get(p.ref)||distance(p.at,previous.get(p.ref))).map(p=>({
    ref:p.ref,before:previous.get(p.ref)??null,after:p.at,angle:p.angle,mirror:!!p.mirror}));
  warnings.push(...(best.notes??before?.warnings??[]));
  if(best.notes)warnings.push(...(best.routing?.warnings??[]));
  return {...best,ok:!best.issues.length,moves,sources,warnings,
    scores:candidates.map(c=>({violations:c.issues.length,cost:c.cost,scale:c.scale,...c.metrics}))};
}

export function svgPreview(d,routing){
  const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  const [a,,c,h]=d.area;
  const rect=([x,y,u,v],stroke,fill='none')=>'<rect x="'+x+'" y="'+(-v)+'" width="'+(u-x)+'" height="'+(v-y)+'" stroke="'+stroke+'" fill="'+fill+'"/>';
  const label=(x,y,s,size=10)=>'<text x="'+x+'" y="'+(-y)+'" font-family="Arial, Microsoft YaHei" font-size="'+size+'" fill="#152d41">'+esc(s)+'</text>';
  const shapes=[rect(d.area,'#647687','#fff'),rect(inset(d.area,d.clearance.page),'#c4d5dc'),
    ...d.keepouts.map(q=>rect(q,'#c55','#fff1e7'))];
  for(const b of d.blocks){
    shapes.push(rect(b.box,'#21846e'),label(b.box[0]+d.clearance.label,b.box[3]-d.clearance.label-13,b.name,13));
    for(const p of b.parts){
      shapes.push(rect(placeBox(p),'#b0c6d8'),rect(shift(p.body,p.at),'#275977','#d6edf6'),label(...p.at,p.ref));
      for(const l of p.labels){
        const box=shift(l.box,p.at);
        shapes.push(rect(box,'#c6904c'),label(box[0],box[1]+1,l.text,Math.min(height(box)*.85,width(box)/Math.max(l.text.length*.65,1))));
      }
    }
  }
  for(const g of routing?.groups??[])for(const [x,y,u,v] of g.segs){
    shapes.push('<path d="M'+x+' '+(-y)+' L'+u+' '+(-v)+'" stroke="#087959" stroke-width="1.8"><title>'+esc(g.net)+'</title></path>');
    for(const [a,b] of [[x,y],[u,v]])shapes.push('<circle cx="'+a+'" cy="'+(-b)+'" r="2" fill="#087959"/>');
  }
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="'+[a-5,-h-5,c-a+10,height(d.area)+10].join(' ')+'">'+shapes.join('')+'</svg>';
}
