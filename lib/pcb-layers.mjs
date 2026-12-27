import {currentGoal,checkGoal,digest} from './stack-goal.mjs';
import {checkPhysical} from './pcb-physical.mjs';
// Shared by the editor gate, board snapshots and offline replay. Keep this
// collector self-contained: it also runs in the installed EDA CLI.
export async function readLayerFacts(eda,board={}){
  const errors=[];
  async function read(key,fn){
    try{board[key]=await fn()}
    catch(e){errors.push(key+' '+String(e?.message??e))}
  }
  await read('copperCount',()=>eda.pcb_Layer.getTheNumberOfCopperLayers());
  await read('layerList',async()=>(await eda.pcb_Layer.getAllLayers()).map(({id,name,type,layerStatus})=>({id,name,type,layerStatus})));
  await read('stack',()=>eda.pcb_Layer.getStackup());
  await read('rules',()=>eda.pcb_Drc.getCurrentRuleConfiguration());
  const fields={
    Line:'Layer Net StartX StartY EndX EndY',Arc:'Layer Net',Pad:'Layer Net',Polyline:'Layer',
    Fill:'Layer Net',Pour:'Layer Net',Poured:'Layer PourPrimitiveId PourFills'
  };
  for(const [type,keys] of Object.entries(fields)){
    if(Object.hasOwn(board,type))continue;
    await read(type,async()=>(await eda['pcb_Primitive'+type].getAll()).map(item=>{
      const row={id:item.getState_PrimitiveId()};
      for(const key of keys.split(' '))row[key]=item['getState_'+key]();
      if(Array.isArray(row.PourFills))row.PourFills=row.PourFills.map(f=>f&&({
        id:f.id,fill:f.fill,lineWidth:f.lineWidth,path:f.path?.getSource?.()??f.path
      }));
      return row;
    }));
  }
  board.layerErrors=errors;
  return board;
}

const copper=id=>Number.isInteger(id)&&(id===1||id===2||(id>=15&&id<=44));
const validCount=n=>Number.isInteger(n)&&n>=2&&n<=32&&n%2===0;
const ids=items=>[...new Set(items)].sort((a,b)=>a-b);
const equal=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
const text=s=>typeof s==='string'&&!!s.trim();
const names=['Line','Arc','Pad','Polyline','Fill','Pour','Poured'];
const words={two:2,four:4,six:6,eight:8,ten:10,twelve:12,fourteen:14,sixteen:16,eighteen:18,twenty:20,双:2,两:2};
const digits='零一二三四五六七八九';
for(let n=2;n<=32;n+=2){
  const tens=Math.floor(n/10);
  words[(tens>1?digits[tens]:'')+(tens?'十':'')+(n%10?digits[n%10]:'')]=n;
}
export function ruleLayerCount(name){
  if(!text(name))return null;
  const found=[];
  for(const m of name.toLowerCase().matchAll(/\b(twenty[- ](?:two|four|six|eight)|thirty[- ]two|two|four|six|eight|ten|twelve|fourteen|sixteen|eighteen|twenty|thirty|\d+)[\s-]*(?:layers?|l)\b|([双两零一二三四五六七八九十百\d]+)\s*层/g)){
    const value=m[1]??m[2];
    const [prefix,unit]=value.split(/[- ]/);
    found.push(unit?(prefix==='thirty'?30:20)+words[unit]:value==='thirty'?30:words[value]??Number(value));
  }
  const unique=ids(found);
  return unique.length===1&&validCount(unique[0])?unique[0]:null;
}

// IPCB_PrimitivePouredPourFill.path is serialized with getSource() by the collector.
export function validFill(f){
  if(f?.fill!==true||!Array.isArray(f.path)||!f.path.length)return false;
  const paths=Array.isArray(f.path[0])?f.path:[f.path];
  return paths.every(p=>Array.isArray(p)&&p.filter(Number.isFinite).length>=3&&
    p.every(n=>Number.isFinite(n)||['L','ARC','CARC','C','R','CIRCLE'].includes(n)));
}

// Projecting existing tracks onto a common layer is a diagnostic only. Count
// strict intersections, not touching endpoints or collinear overlaps.
export function projection(lines){
  const lower=lines.filter(l=>copper(l.Layer)&&l.Layer!==1&&l.Net);
  if(!lower.some(l=>l.Layer>2))return {count:0,examples:[]};
  if(lower.some(l=>![l.StartX,l.StartY,l.EndX,l.EndY].every(Number.isFinite)))return {count:null,examples:[]};
  const ordered=lower.map(l=>({...l,min:Math.min(l.StartX,l.EndX),max:Math.max(l.StartX,l.EndX)})).sort((a,b)=>a.min-b.min);
  let count=0;
  const examples=[];
  for(let i=0;i<ordered.length;i++){
    const a=ordered[i],x=a.StartX,y=a.StartY,dx=a.EndX-x,dy=a.EndY-y;
    for(let j=i+1;j<ordered.length&&ordered[j].min<=a.max;j++){
      const d=ordered[j];
      if(a.Net===d.Net||a.Layer===d.Layer)continue;
      const u=d.StartX,v=d.StartY,s=d.EndX-u,r=d.EndY-v,z=dx*r-dy*s;
      if(Math.abs(z)<1e-10)continue;
      const t=((u-x)*r-(v-y)*s)/z,f=((u-x)*dy-(v-y)*dx)/z;
      if(t>0&&t<1&&f>0&&f<1){
        count++;
        if(examples.length<10)examples.push({nets:[a.Net,d.Net],layers:[a.Layer,d.Layer],
          xMil:+(x+t*dx).toFixed(3),yMil:+(y+t*dy).toFixed(3)});
      }
    }
  }
  return {count,examples};
}

export function inspectLayers(board,record={},options={}){
  const {partial=false,project=false}=options;
  const b=board??{},issues=[],missing=[],warnings=[];
  if(Array.isArray(b.layerErrors))missing.push(...b.layerErrors);
  const editor=validCount(b.copperCount)?b.copperCount:null;
  if(!editor)missing.push('编辑器铜层数缺测或无效');
  const list=Array.isArray(b.layerList)?b.layerList:[];
  // Some builds also list unused, unaddressable signal slots (e.g. IDs 45/46).
  const layers=list.filter(r=>copper(r?.id)||(r?.layerStatus!==0&&['SIGNAL','PLANE'].includes(r?.type)));
  const enabled=layers.filter(r=>r.layerStatus===1||r.layerStatus===2);
  const active=ids(enabled.map(r=>r.id));
  if(!layers.length||list.some(r=>!Number.isInteger(r?.id))||layers.some(r=>!copper(r.id)||![0,1,2].includes(r.layerStatus)||
      !['SIGNAL','PLANE'].includes(r.type))||ids(layers.map(l=>l.id)).length!==layers.length)
    missing.push('缺少有效的图层 ID、类型或启用状态');
  if(layers.length&&(!active.includes(1)||!active.includes(2)))issues.push('启用铜层缺少顶层或底层');
  const rows=b.stack?.layers;
  const copperRows=Array.isArray(rows)?rows.filter(r=>r?.kind==='copper'):[];
  const physical=ids(copperRows.map(r=>r.layerId));
  if(!physical.length||physical.length!==copperRows.length||physical.some(id=>!copper(id))||
      rows.some(r=>!['copper','dielectric','other'].includes(r?.kind)))missing.push('物理叠层或唯一铜层 ID 缺测');
  if(physical.length===copperRows.length&&physical.length&&(!physical.includes(1)||!physical.includes(2)))issues.push('物理叠层缺少顶层或底层');
  const goal=currentGoal()??options.goal;
  checkGoal(b,record,goal,issues,missing);
  if(!goal&&b.Component?.some(c=>/^XC7Z/i.test(c.ManufacturerId))&&b.Pad?.some(p=>/DDR.*DQ/i.test(p.Net)))
    missing.push('GOAL_REQUIRED 登记原始层数目标后核对，保留候选分析');
  const ruleName=b.rules?.name;
  const inferred=ruleLayerCount(ruleName);
  let rules=inferred;
  if(!text(ruleName))missing.push('板厂规则名缺测');
  if(record.ruleName!=null&&record.ruleName!==ruleName&&text(ruleName))issues.push('现场板厂规则与项目记录不同');
  if(record.ruleLayers!=null){
    if(!validCount(record.ruleLayers))missing.push('规则对应层数无效');
    else if(inferred&&inferred!==record.ruleLayers)issues.push('声明的板厂规则层数与现场规则名冲突');

  }
  if(!inferred&&goal?.rule&&b.rules?.config&&digest(b.rules.config)===goal.rule.hash){
    rules=goal.rule.layers;
    if(record.ruleLayers!=null&&rules!==record.ruleLayers)issues.push('声明规则层数与已登记样本不符');
  }
  if(!rules)missing.push('板厂规则对应层数缺测，自定义配置需与登记的同层板厂规则内容一致');
  const counts={planned:record.layers??goal?.selected??null,editor,enabled:layers.length?active.length:null,physical:physical.length||null,rules};
  if(new Set(Object.values(counts).filter(n=>n!=null)).size>1)
    issues.push('层数冲突 '+Object.entries(counts).map(([k,v])=>k+'='+(v??'?')).join(' '));
  if(active.length&&physical.length&&!equal(active,physical))
    issues.push('启用铜层 ID ['+active+'] 与物理铜层 ID ['+physical+'] 不一致');
  const used=new Set(),byLayer=new Map();
  const plane=new Set(enabled.filter(r=>r.type==='PLANE').map(r=>r.id));
  const get=k=>Array.isArray(b[k])?b[k]:[];
  for(const k of names){
    if(!Array.isArray(b[k])){missing.push('缺少图元列表 '+k);continue}
    for(const p of get(k)){
      const id=p?.Layer;
      if(!Number.isInteger(id)||id<=0){missing.push(k+' 图层 ID 缺测');continue}
      if(k==='Pad'&&![1,2,12].includes(id))issues.push('焊盘层号无效 '+id);
      if(!copper(id)){
        if(['Pour','Poured'].includes(k)||(['Line','Arc'].includes(k)&&p.Net))issues.push(k+' 网络图元位于非铜层 '+id);
        continue;
      }
      used.add(id);
      if(!byLayer.has(id))byLayer.set(id,{id,lines:0,arcs:0,mm:0,nets:new Set()});
      const entry=byLayer.get(id);
      if(k==='Line'||k==='Arc'){
        if(plane.has(id))issues.push('内电层出现走线 '+id+' '+(p.Net??p.id));
        if(p.Net)entry.nets.add(p.Net);
        if(k==='Arc'){entry.arcs++;continue}
        entry.lines++;
        if([p.StartX,p.StartY,p.EndX,p.EndY].every(Number.isFinite))
          entry.mm+=Math.hypot(p.EndX-p.StartX,p.EndY-p.StartY)*.0254;
        else missing.push('导线端点缺测 '+(p.id??id));
      }
    }
  }
  const actual=ids(used);
  if((record.layers===2||editor===2||rules===2)&&actual.some(id=>id>2))issues.push('双层约束下检测到内层铜图元');
  for(const id of actual){
    if(layers.length&&!active.includes(id))issues.push('图元使用未启用铜层 '+id);
    if(physical.length&&!physical.includes(id))issues.push('图元使用物理叠层外铜层 '+id);
  }
  const usage=actual.map(id=>{
    const entry=byLayer.get(id);
    return {...entry,mm:+entry.mm.toFixed(2),nets:[...entry.nets].sort()};
  });
  const tracks=usage.filter(r=>r.lines||r.arcs);
  if(tracks.some(t=>t.id>2)){
    const sum=tracks.reduce((n,t)=>n+t.mm,0),bottom=byLayer.get(2)?.mm??0;
    if(sum>0&&bottom/sum<.1)warnings.push('已有内层走线而底层直线长度占比低于 10%，复核分区、走廊及内层用途');
  }
  if(active.length>2){
    for(const r of enabled.filter(x=>x.id>2)){
      const role=record.layerRoles?.[r.id];
      if(!text(role))(partial&&!record.layers?warnings:missing).push('缺少内层用途 layerRoles.'+r.id);
      else if(r.type==='PLANE'&&!/^(plane|reference|power-plane|ground-plane|参考面|电源面|地平面)$/i.test(role))issues.push('内电层用途与实际层类型冲突 '+r.id);
      else if(!/^(signal|routing|信号|信号层|plane|reference|power-plane|ground-plane|参考面|电源面|地平面)$/i.test(role))missing.push('未识别内层用途 '+r.id);
      else if(/^(plane|reference|power-plane|ground-plane|参考面|电源面|地平面)$/i.test(role)&&tracks.some(t=>t.id===r.id))
        issues.push('计划平面层被用作走线层 '+r.id);
    }
  }
  const pours=get('Pour'),filled=get('Poured'),filledIds=new Set(),unknownFill=new Set();
  for(const p of filled){
    if(!Array.isArray(b.Pour))continue;
    const parent=pours.find(q=>q?.id&&p?.PourPrimitiveId===q.id&&p.Layer===q.Layer);
    if(!parent){issues.push('实际填充与覆铜定义无法对应 '+p?.id);continue}
    if(!Array.isArray(p.PourFills)||p.PourFills.some(f=>f?.fill!==false&&!validFill(f))){
      missing.push('铜区填充数据缺测 '+parent.id);
      unknownFill.add(parent.id);
    }
    if(p.PourFills?.some?.(validFill))filledIds.add(parent.id);
  }
  const multi=Object.values(counts).some(n=>n>2);
  const physicalReadback=checkPhysical(b.stack,record.physicalSpec,multi,issues,missing);
  const returnPath=record.returnPath??(multi?null:{mode:'pour',net:'GND',layers:[1,2]});
  const pending=partial||!Array.isArray(b.Pour)||!Array.isArray(b.Poured)?warnings:issues;
  for(const p of pours)if(p&&!filledIds.has(p.id)&&!unknownFill.has(p.id))pending.push('覆铜未读到实际填充 '+p.Net+' 层 '+p.Layer);
  const reference=[];
  if(!returnPath)missing.push('多层板须显式声明 returnPath，不能沿用双层覆铜默认值');
  else if(returnPath.mode==='pour'){
    if(!text(returnPath.net)||!Array.isArray(returnPath.layers)||!returnPath.layers.length||
       returnPath.layers.some(id=>!copper(id)))missing.push('回流网络及预期覆铜层缺测');
    else for(const id of ids(returnPath.layers)){
      if(active.length&&!active.includes(id))issues.push('回流方案使用未启用层 '+id);
      const intended=pours.filter(p=>p?.Layer===id&&p.Net===returnPath.net);
      if(intended.some(p=>filledIds.has(p.id)))reference.push(id);
      else if(!intended.some(p=>unknownFill.has(p.id)))pending.push('缺少已填充的 '+returnPath.net+' 覆铜，层 '+id);
    }
  }else if(['plane','routed'].includes(returnPath.mode)){
    if(!text(returnPath.net)||!text(returnPath.evidence))missing.push('替代回流方案需网络与复核证据');
    if(returnPath.mode==='plane'&&!plane.has(returnPath.layer))issues.push('指定的回流内电层未启用或类型不符');
    if(returnPath.mode==='routed'&&!tracks.some(t=>t.nets.includes(returnPath.net)))
      pending.push('未读到替代回流方案中的走线');
    warnings.push('人工核验替代回流路径与参考连续性');
  }else missing.push('未知回流方案');
  const summary={physicalReadback,counts,ruleName,active,physical,used:actual,usage,reference,
    pours:pours.length,filled:filledIds.size,projection:project?projection(get('Line')):undefined};
  return {...summary,status:issues.length?'BLOCKED':missing.length?'INCOMPLETE':'OK',
    issues:[...new Set(issues)],missing:[...new Set(missing)],warnings:[...new Set(warnings)]};
}
