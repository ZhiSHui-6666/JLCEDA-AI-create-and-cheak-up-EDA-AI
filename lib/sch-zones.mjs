// Shared by planning, post-write checks and routing. All distances are in 10 mil.
import {moduleMetrics} from './sch-topology.mjs';
import { validBox, inside, overlap, union, shift, textBox, segments } from './sch-geometry.mjs';

export const DEFAULT_CLEARANCE=Object.freeze({page:30,frame:20,part:20,label:15,wire:10,keepout:20});
export const inset=([x,y,u,v],n)=>[x+n,y+n,u-n,v-n];
export const grow=(box,n)=>inset(box,-n);
export const titleZone=([a,b,c,d])=>[a+.7*(c-a),b,c,b+.25*(d-b)];
export const contentBox=([x,y,u,v],title)=>[x,y,u,v-title];
const point=([x,y])=>[x,y,x,y];
const rect=([x,y,a,b])=>[Math.min(x,a),Math.min(y,b),Math.max(x,a),Math.max(y,b)];
export const sameFrame=(a,b)=>a.every((v,i)=>Math.abs(v-b[i])<=.01);

export function spacing(d={}){
  const input=d.clearance??{};
  if(typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!Object.hasOwn(DEFAULT_CLEARANCE,k)))
    throw Error('未知的分区间距字段');
  const rules={...DEFAULT_CLEARANCE,...input};
  if(Object.values(rules).some(n=>!Number.isFinite(n)||n<=0))throw Error('分区间距需为正数');
  return rules;
}

export function constraints(d){
  if(!validBox(d.area)) throw Error('图幅无效');
  const clearance=spacing(d),title=d.title??35;
  if(!Number.isFinite(title)||title<=0)throw Error('标题预留高度无效');
  const keepouts=d.keepouts??[titleZone(d.area)];
  if(!Array.isArray(keepouts)||!keepouts.every(validBox))throw Error('标题栏或禁入区无效');
  return {area:d.area,clearance,title,keepouts};
}

// The body and pins have a different clearance from printed annotations.
export function envelopes(p,rules){
  const pins=(p.pins??[]).map(q=>point(q));
  const physical=union([p.body,...pins]);
  const printed=p.labels.map(l=>l.box);
  return {
    actual:union([physical,...printed]),
    reserved:union([grow(physical,rules.part),...printed.map(b=>grow(b,rules.label))])
  };
}

export function frameLimits(box,name,d){
  const {clearance:r,title}=d,issues=[];
  if(!inside(box,inset(d.area,r.page)))issues.push({code:'分区越界或贴图纸外框',refs:[name],min:r.page});
  if(!validBox(contentBox(box,title)))issues.push({code:'分区高度不足',refs:[name]});
  if(d.keepouts.some(q=>overlap(box,q,r.keepout)))issues.push({code:'分区侵入标题栏或禁区间距',refs:[name],min:r.keepout});
  return issues;
}
export function partLimits(p,box,name,d){
  const region=contentBox(box,d.title),r=d.clearance,issues=[];
  const needs=(local,n,code,label)=>{
    if(!inside(shift(local,p.at),inset(region,n)))issues.push({code,refs:[p.ref,name],min:n,...(label?{label}:{})});
  };
  needs(p.body,r.part,'本体越框、贴框或占标题区');
  if(p.pins?.length)needs(union(p.pins.map(point)),r.part,'引脚越框、贴框或占标题区');
  for(const l of p.labels)needs(l.box,r.label,'标注越框、贴框或占标题区',l.text);
  return issues;
}

export function verifyIdentity(sheet,plan){
  const saved=plan?.origin?.target;
  if(saved&&(!sheet.target||!saved.projectId||!saved.documentId||
      saved.projectId!==sheet.target.projectId||saved.documentId!==sheet.target.documentId))
    throw Error('方案与回读的工程或文档身份不符');
  if(sheet.unit&&sheet.unit!=='10mil')throw Error('现场单位应为 10mil');
}

// A repeated designator on a split symbol must be resolved by primitive ID.
export function associate(parts,blocks){
  const assignments=[],errors=[],seen=new Set();
  for(const b of blocks)for(const planned of b.parts){
    const matches=parts.filter(p=>planned.id?p.id===planned.id:p.ref===planned.ref);
    const actual=matches[0];
    if(matches.length!==1||seen.has(actual)||
       (actual.ref!==planned.ref&&!planned.ref.startsWith(actual.ref+'#'))){
      errors.push({code:'位号缺失、身份变化或多单元未绑定',refs:[planned.ref,b.name]});continue;
    }
    seen.add(actual);
    const measured={...planned,id:actual.id,at:actual.at,body:actual.body,labels:actual.labels,
      angle:actual.angle,mirror:actual.mirror,pinNumbers:actual.pins.every(q=>q.n!=null)?actual.pins.map(q=>q.n):undefined,pinSides:actual.pins.every(q=>q.side)?actual.pins.map(q=>q.side):undefined,pins:actual.pins.map(q=>[q.x-actual.at[0],q.y-actual.at[1]])};
    assignments.push({b,planned,measured});
  }
  for(const p of parts)if(!seen.has(p))errors.push({code:'现场有未分配器件',refs:[p.ref]});
  return {assignments,errors};
}

export function checkZones(sheet,boxes,plan,netLabels){
  verifyIdentity(sheet,plan);
  const page=[0,0,sheet.width,sheet.height];
  const d=constraints(plan??{area:page});
  const r=d.clearance,issues=[],missing=[];
  if(!inside(d.area,page))issues.push({code:'方案图幅超出现场图纸'});
  if(!boxes.length)issues.push({code:'未读到分区框'});
  const owner=box=>boxes.findIndex(b=>inside(box,b));
  const declared=plan?.blocks??[];
  const names=boxes.map((box,i)=>declared.find(b=>sameFrame(b.box,box))?.name??'框'+(i+1));
  for(const [i,box] of boxes.entries()){
    issues.push(...frameLimits(box,names[i],d));
    for(let j=0;j<i;j++)if(overlap(box,boxes[j],r.frame))
      issues.push({code:'分区交叠、共边或净距不足',refs:[names[i],names[j]],min:r.frame});
    const allowed=inset(box,r.label);
    const titles=sheet.texts.filter(t=>{
      const extent=textBox(t);
      return inside(extent,allowed)&&extent[1]>=box[3]-d.title;
    });
    const match=declared.find(b=>sameFrame(b.box,box));
    if(plan&&!match)issues.push({code:'现场框与方案不一致',refs:[names[i]],box});
    if(!titles.some(t=>match?t.text.trim()===match.name.trim():!!t.text.trim()))
      issues.push({code:'分区标题缺失、错位或距离不足',refs:[names[i]]});
  }
  if(plan){
    for(const b of declared)if(!boxes.some(q=>sameFrame(q,b.box)))
      issues.push({code:'未找到方案分区框',refs:[b.name],box:b.box});
    const {assignments,errors}=associate(sheet.parts,declared);
    issues.push(...errors);
    if(!errors.length)for(const b of declared){
      const parts=assignments.filter(item=>item.b===b).map(item=>item.measured);
      const result=moduleMetrics({...b,parts},d.title);
      issues.push(...result.issues);
    }
    for(const {b,measured:p,planned} of assignments){
      const i=owner(shift(p.body,p.at));
      if(i<0||!sameFrame(boxes[i],b.box))issues.push({code:'器件未落在指定分区',refs:[p.ref,b.name],actual:names[i]??'框外'});
      if(planned.locked&&planned.at.some((v,k)=>Math.abs(v-p.at[k])>.01))
        issues.push({code:'锁定器件位置变化',refs:[p.ref]});
      if((planned.angle-p.angle)%360||!!planned.mirror!==!!p.mirror)
        issues.push({code:'目标器件姿态变化',refs:[p.ref]});
      issues.push(...partLimits(p,b.box,b.name,d));
    }
  }else{
    missing.push('未给 --layout，分区归属缺测');
    for(const p of sheet.parts){
      const i=owner(shift(p.body,p.at));
      if(i<0)issues.push({code:'器件在框外',refs:[p.ref]});
      else issues.push(...partLimits({...p,pins:p.pins.map(q=>[q.x-p.at[0],q.y-p.at[1]])},boxes[i],names[i],d));
    }
  }
  const inBlock=(box,n,anchor=box)=>boxes.some(b=>inside(anchor,b)&&inside(box,inset(contentBox(b,d.title),n)));
  for(const w of sheet.wires)for(const s of segments(w.line))
    if(!inBlock(rect(s),r.wire))issues.push({code:'导线越框、贴框或占标题区',refs:[w.net||w.id],segment:s,min:r.wire});
  for(const f of sheet.flags)if(!inBlock(point([f.x,f.y]),r.wire))
    issues.push({code:'旗标靠框或在框外',refs:[f.net||f.id],min:r.wire});
  for(const t of netLabels)if(!inBlock(t.box,r.label,t.anchor))
    issues.push({code:'网名越框、贴框或占标题区',refs:[t.text],min:r.label});
  return {issues,missing};
}
