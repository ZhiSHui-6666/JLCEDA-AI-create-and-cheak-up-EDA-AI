import {inferRole} from './copper-library.mjs';
import {validFill} from './pcb-layers.mjs';

const list=v=>Array.isArray(v)?v:[];
const text=v=>typeof v==='string'&&v.trim();
const pos=v=>Number.isFinite(v)&&v>0;
const xy=v=>Array.isArray(v)&&v.length===2&&v.every(Number.isFinite);
export const boxOk=v=>Array.isArray(v)&&v.length===4&&v.every(Number.isFinite)&&v[0]<v[2]&&v[1]<v[3];
const overlap=([x,y,u,v],[a,c,d,e])=>x<=d&&a<=u&&y<=e&&c<=v;
const orderOf=b=>list(b.stack?.layers).filter(l=>l.kind==='copper').map(l=>l.layerId);
const refOf=(b,s)=>s.returnPath??(orderOf(b).length===2?{net:'GND',mode:'pour',layers:[1,2]}:null);
const refLayers=r=>r?.mode==='plane'?[r.layer]:r?.mode==='pour'?list(r.layers):[];
const netList=b=>[...new Set([...list(b.Pad),...list(b.Line),...list(b.Via)].map(a=>a.Net).filter(text))];
const zones=b=>[...list(b.Pour),...list(b.Fill)].filter(a=>a.Net&&orderOf(b).includes(a.Layer));
const roles=['reference','power','switch','thermal','sensitive'];
const keyOf=(net,layer)=>net+'@'+layer;
const pins=(b,l)=>[...list(b.Pad).filter(a=>a.Layer===l||a.Layer===12&&a.Metallization!==false),
  ...list(b.Via).filter(a=>a.ViaType===0)];
const defined=p=>p&&typeof p==='object'&&!Array.isArray(p);
const plane=(b,s,l)=>list(b.layerList).some(a=>a.id===l&&a.type==='PLANE')||
  /^(plane|reference|power-plane|ground-plane|参考面|地平面|电源面)$/i.test(s.layerRoles?.[l]);

// Advisory draft. Never invent networks for numbered planes or approve a trace.
export function draftCopper(b,s){
  const copperPlan=structuredClone(list(s.copperPlan)),ref=refOf(b,s);
  function add(net,layer,role){
    if(!copperPlan.some(p=>p.net===net&&p.layer===layer))
      copperPlan.push({net,layer,role,anchors:[],evidence:''});
  }
  for(const id of refLayers(ref))add(ref.net,id,'reference');
  for(const a of zones(b))add(a.Net,a.Layer,inferRole(a.Net));
  for(const id of orderOf(b))if(plane(b,s,id)&&!copperPlan.some(p=>p.layer===id))add('',id,'unknown');
  const draft={...s,copperPlan,copperTraces:s.copperTraces??[]};
  const candidates=netList(b).map(net=>({net,hint:inferRole(net)})).filter(a=>a.hint!=='unknown'&&
    !copperPlan.some(p=>p.net===a.net)&&!draft.copperTraces.some(p=>p.net===a.net)&&
    !(ref?.mode==='routed'&&ref.net===a.net));
  return {draft,candidates,possibleAnchors:copperPlan.map(p=>({net:p.net,layer:p.layer,
    ids:pins(b,p.layer).filter(a=>a.Net===p.net).slice(0,6).map(a=>a.id)}))};
}

// Reservations are explicit exclusions, not bounding boxes of the ground plane.
export function reservedFor(s,net){
  const obstacles=[],viaKeepouts=[];
  for(const p of list(s.copperPlan))if(p?.net!==net&&boxOk(p?.exclusiveMil)){
    obstacles.push({box:p.exclusiveMil,layer:p.layer,net:p.net});
    viaKeepouts.push(p.exclusiveMil);
  }
  return {obstacles,viaKeepouts};
}
function intrudes(a,r){
  if(a.StartX!=null){
    let left=0,right=1;
    for(const [i,x,d] of [[0,a.StartX,a.EndX-a.StartX],[1,a.StartY,a.EndY-a.StartY]]){
      const lo=r[i]-a.LineWidth/2,hi=r[i+2]+a.LineWidth/2;
      if(!d){if(x<lo||x>hi)return false;continue}
      const t=(lo-x)/d,u=(hi-x)/d;
      left=Math.max(left,Math.min(t,u));right=Math.min(right,Math.max(t,u));
    }
    return left<=right;
  }
  const [,w,h=w]=a.Pad??[null,a.Diameter,a.Diameter],rad=(a.Rotation??0)*Math.PI/180;
  const c=Math.abs(Math.cos(rad)),s=Math.abs(Math.sin(rad)),dx=(w*c+h*s)/2,dy=(w*s+h*c)/2;
  if(![dx,dy,a.X,a.Y].every(Number.isFinite))return null;
  return overlap(r,[a.X-dx,a.Y-dy,a.X+dx,a.Y+dy]);
}

// Only carve a measured signal transition out of the projection. A named
// exception without an actual two-layer endpoint and nearby return cannot match.
function reliefs(b,p,line,points,need,warnings){
  const disks=[],rule=p.transition;
  for(const [x,y] of points){
    const at=(u,v)=>Math.hypot(x-u,y-v)<.01;
    const via=list(b.Via).find(a=>a.ViaType===0&&a.Net===line.Net&&at(a.X,a.Y));
    if(!via||!list(b.Line).some(a=>a.Net===line.Net&&a.Layer!==line.Layer&&
      (at(a.StartX,a.StartY)||at(a.EndX,a.EndY))))continue;
    const key=line.Net+' '+via.id+' L'+p.layer;
    if(!pos(via.Diameter)||!pos(rule?.clearanceMil)||!pos(rule?.maxReturnMil)||!text(rule?.evidence)){
      need(key+' 需换层避空净距、回流孔距离和依据');continue;
    }
    const ret=list(b.Via).find(a=>a.Net===p.net&&a.ViaType===0&&
      Math.hypot(x-a.X,y-a.Y)<=rule.maxReturnMil);
    if(!ret){need(key+' 附近无可核实的同参考网贯通孔');continue}
    const r=via.Diameter/2+rule.clearanceMil;
    disks.push([x,y,r]);
    warnings.push(key+' 仅扣除半径 '+r+' mil 的端点圆，复核回流孔 '+ret.id);
  }
  return disks;
}

export function planReview(b,s={},stage='placement'){
  if(!['plan','placement','final'].includes(stage))throw Error('阶段仅支持 plan / placement / final');
  const issues=[],missing=[],checks=[],warnings=[];
  const fail=(code,msg)=>issues.push(code+' '+msg),need=msg=>missing.push('PLAN_MISSING '+msg);
  const order=orderOf(b),ref=refOf(b,s),final=stage==='final',placed=stage!=='plan';
  const plans=list(s.copperPlan).filter(defined),routes=list(s.copperTraces).filter(defined);
  const has=(net,layer)=>plans.some(p=>p.net===net&&p.layer===layer);
  if(b.unit!=='mil'||order.length<2||new Set(order).size!==order.length)need('缺 mil 快照和实际铜层顺序');
  if(b.copperCount!==order.length||s.layers!==undefined&&s.layers!==order.length)fail('LAYER','铜层数与规划不符');
  if(!Array.isArray(b.Pad)||!Array.isArray(b.Line)||!Array.isArray(b.Via))need('需导入后的焊盘、线与孔');
  if(!Array.isArray(s.copperPlan)||s.copperPlan.length!==plans.length)need('需显式 copperPlan 数组，纯走线方案填 []');
  if(s.copperTraces!=null&&(!Array.isArray(s.copperTraces)||routes.length!==s.copperTraces.length))need('copperTraces 格式');
  if(!ref||!text(ref.net)||(!refLayers(ref).length&&!(ref.mode==='routed'&&text(ref.evidence))))need('回流网络、方式或层');
  for(const layer of refLayers(ref))if(!plans.some(p=>p.net===ref.net&&p.layer===layer&&p.role==='reference'))
    need('回流参考 '+keyOf(ref.net,layer));
  for(const layer of order)if(plane(b,s,layer)&&!plans.some(p=>p.layer===layer&&['power','reference'].includes(p.role)))
    need('内层用途与铜区 '+layer);
  for(const t of routes){
    if(!text(t.net)||!text(t.evidence))need('走线替代依据 '+t.net);
    if(plans.some(p=>p.net===t.net))fail('CONFLICT',t.net+' 同时声明纯走线与铺铜');
  }
  for(const net of netList(b))if(inferRole(net)!=='unknown'&&
      !plans.some(p=>p.net===net)&&!routes.some(t=>t.net===net)&&!(ref?.mode==='routed'&&ref.net===net))
    need(net+' 选择 copperPlan 或有依据的 copperTraces');
  for(const a of zones(b))if(!has(a.Net,a.Layer))need('实际铜区未登记 '+keyOf(a.Net,a.Layer));
  if(final){
    if(ref?.mode==='routed'&&![...list(b.Line),...list(b.Arc)].some(l=>l.Net===ref.net))
      need('走线回流缺少实际路径 '+ref.net);
    for(const k of ['Pour','Poured','Fill','Via','Pad','Line','Arc'])if(!Array.isArray(b[k]))need('快照缺 '+k);
    for(const r of list(b.Poured))if(Array.isArray(b.Pour)&&!b.Pour.some(p=>p.id&&p.id===r.PourPrimitiveId&&p.Layer===r.Layer))
      fail('EMPTY','填充与定义无法对应 '+r.id);
    for(const a of list(b.Pour)){
      const rows=list(b.Poured).filter(f=>f.Layer===a.Layer&&f.PourPrimitiveId===a.id);
      if(!Array.isArray(b.Poured)||rows.some(r=>!Array.isArray(r.PourFills)||r.PourFills.some(f=>f?.fill!==false&&!validFill(f))))
        need('填充轮廓缺测 '+a.id);
      else if(!rows.some(r=>r.PourFills.some(validFill)))fail('EMPTY',keyOf(a.Net,a.Layer)+' '+a.id+' 未实际填充');
    }
  }
  for(const [i,p] of plans.entries()){
    const {net,layer,role}=p,key=keyOf(net,layer),anchors=list(p.anchors);
    if(!text(net)||!roles.includes(role)||!text(p.evidence))need(key+' 需用途、实际网络和依据');
    if(!order.includes(layer))fail('LAYER',key+' 未启用');
    if(p.anchors!=null&&!Array.isArray(p.anchors))need(key+' anchors 应为数组');
    if(p.transition!=null&&(role!=='reference'||!pos(p.transition.clearanceMil)||!pos(p.transition.maxReturnMil)||!text(p.transition.evidence)))
      need(key+' 换层避空参数不全');
    if(p.protect!=null&&(role!=='reference'||!Array.isArray(p.protect)||!p.protect.every(text)))need(key+' protect 需参考面及网名数组');
    if([p.minMm2,p.maxMm2].some(v=>v!=null&&!pos(v))||p.minMm2>p.maxMm2)fail('AREA',key+' 面积范围无效');
    if(!anchors.length&&(final||!text(p.anchorIntent)))need(key+' 需锚点或规划落点');
    if(anchors.some(a=>!text(a))||new Set(anchors).size!==anchors.length)fail('ANCHOR',key+' 锚点无效或重复');
    const onLayer=pins(b,layer).filter(a=>a.Net===net),pin=id=>onLayer.find(a=>a.id===id);
    if(placed&&anchors.some(id=>!pin(id)))fail('ANCHOR',key+' 锚点网络、层或孔跨层不符');
    if(final&&!zones(b).some(a=>a.Net===net&&a.Layer===layer)&&
        !list(b.layerList).some(l=>l.id===layer&&l.type==='PLANE'))fail('EMPTY',key+' 没有计划中的铜区');
    if(inferRole(net)==='switch'&&role!=='switch')fail('SW_AREA',key+' 开关节点须按 switch 限面积');
    if(role==='switch'&&!pos(p.maxMm2))need(key+' 缺开关节点面积上限');
    if((role==='sensitive'||inferRole(net)==='sensitive')&&!text(p.sensitiveReview))fail('SENSITIVE',key+' 缺敏感节点独立评审');
    if(['power','thermal'].includes(role)&&!pos(p.minMm2))need(key+' 缺项目最小铜面积');
    if(role==='thermal'){
      if(!text(p.pad)||!text(p.process)||!anchors.includes(p.pad))need(key+' 需热焊盘和工艺');
      if(placed&&p.pad&&!list(b.Pad).some(a=>a.id===p.pad&&a.Net===net&&pin(p.pad)))fail('THERMAL_NET',key+' 热焊盘归属错误');
    }
    if(p.sense&&(anchors.includes(p.sense)||!text(p.senseEvidence)||!list(b.Pad).some(a=>a.id===p.sense&&a.Net===net)))
      fail('SENSE_ANCHOR',key+' 独立采样点与载流锚点必须分开');
    for(const field of ['zoneMil','exclusiveMil'])if(p[field]!=null&&!boxOk(p[field]))fail('RESERVED',key+' '+field+' 格式错误');
    if(role!=='reference'&&!boxOk(p.zoneMil))need(key+' 非参考铜需规划范围 zoneMil');
    for(const q of plans.slice(0,i))if(q.layer===layer&&q.net!==net&&boxOk(p.zoneMil)&&boxOk(q.zoneMil)&&overlap(p.zoneMil,q.zoneMil)){
      if(!Number.isInteger(p.priority)||!Number.isInteger(q.priority)||p.priority===q.priority)
        fail('PRIORITY',key+' 与 '+q.net+' 预留区重叠且优先级不清');
      else warnings.push(key+' 与 '+q.net+' 重叠，重算后人工核实避让优先级');
    }
    if(placed&&boxOk(p.zoneMil))for(const id of anchors){
      const a=pin(id);
      if(a&&!overlap(p.zoneMil,[a.X,a.Y,a.X,a.Y]))fail('RESERVED',key+' 锚点在规划范围外 '+id);
    }
    if(placed&&boxOk(p.exclusiveMil)){
      const items=[...list(b.Line).filter(l=>l.Layer===layer),...list(b.Pad).filter(a=>a.Layer===layer||a.Layer===12),...list(b.Via)];
      for(const a of items)if(a.Net!==net){
        const hit=intrudes(a,p.exclusiveMil);
        if(hit===null)need(key+' 异形焊盘包络缺测 '+a.id);
        else if(hit)fail('RESERVED',key+' 专用区受阻 '+a.id);
      }
      if(list(b.Arc).some(a=>a.Layer===layer&&a.Net!==net))need(key+' 弧线与专用区需额外几何复核');
    }
    if(p.maxVias!=null){
      if(!Number.isInteger(p.maxVias)||p.maxVias<0||!boxOk(p.zoneMil))need(key+' 孔数预算需有效范围');
      else if(placed&&list(b.Via).filter(a=>a.Net===net&&overlap(p.zoneMil,[a.X,a.Y,a.X,a.Y])).length>p.maxVias)
        fail('STITCH',key+' 区域同网孔超出项目预算');
    }
    if(role==='power'){
      if(!pos(p.minNeckMm)||!text(p.loadEvidence))need(key+' 需保宽值和负载、铜厚、温升或压降依据');
      if(placed){
        const paths=p.corridors??(anchors.length===2?[{from:anchors[0],to:anchors[1]}]:[]);
        if(!list(paths).length||!anchors.length||anchors.some(id=>!list(paths).some(t=>t?.from===id||t?.to===id)))
          need(key+' 登记源到各负载的 corridors');
        for(const t of list(paths)){
          const a=pin(t?.from),z=pin(t?.to),via=t?.viaMil??[];
          if(!a||!z||a===z||![a.id,z.id].every(id=>anchors.includes(id))||!Array.isArray(via)||!via.every(xy)){
            need(key+' 走廊端点或拐点无效');continue;
          }
          if(final&&pos(p.minNeckMm))checks.push({layer,code:'NECK',name:key+' '+a.id+'→'+z.id,
            anchor:a.id,width:p.minNeckMm,points:[[a.X,a.Y],...via,[z.X,z.Y]]});
        }
      }
    }
  }

  const fast=new Set([...list(s.highSpeed?.pairs).flatMap(t=>[t.p,t.n]),
    ...list(s.highSpeed?.groups).flatMap(g=>list(g.members).map(m=>m[0])),
    ...plans.flatMap(p=>list(p.protect)),...netList(b).filter(n=>inferRole(n)==='unknown'&&/(?:^|[_/])(?:DDR\d*|DQ[S]?\d*|CLK\d*|CK_[PN])(?:$|[_/])/i.test(n))]);
  const refs=plans.filter(r=>r.role==='reference');
  if(fast.size&&!refs.length)need('高速网络需连续参考面');
  for(const net of fast){
    const wires=list(b.Line).filter(l=>l.Net===net);
    if(final&&!wires.length)need(net+' 缺少高速路径');
    if(placed&&list(b.Arc).some(a=>a.Net===net))need(net+' 弧形参考投影暂不支持');
    for(const l of wires){
      const near=refs.filter(p=>order.includes(l.Layer)&&Math.abs(order.indexOf(p.layer)-order.indexOf(l.Layer))===1);
      const explicit=near.filter(p=>list(p.protect).includes(net));
      const active=explicit.length?explicit:near;
      if(!active.length){need(net+' 层 '+l.Layer+' 无相邻参考面');continue}
      if(active.length>1&&!explicit.length){need(net+' 多个相邻参考面，需用 protect 指定');continue}
      if(!final)continue;
      const points=[[l.StartX,l.StartY],[l.EndX,l.EndY]];
      if(!points.every(xy)||!pos(l.LineWidth)){need(net+' 缺路径或线宽');continue}
      for(const p of active)if(p.anchors?.length)checks.push({layer:p.layer,code:'REFERENCE_SPLIT',
        name:net+' '+l.id+' L'+l.Layer+'→L'+p.layer,anchor:p.anchors[0],width:l.LineWidth*.0254,points,reliefs:reliefs(b,p,l,points,need,warnings)});
    }
  }
  return {stage,status:issues.length?'BLOCKED':missing.length?'INCOMPLETE':'OK',issues:[...new Set(issues)],
    missing:[...new Set(missing)],warnings:[...new Set(warnings)],zones:plans.length,traces:routes.length,checks};
}
