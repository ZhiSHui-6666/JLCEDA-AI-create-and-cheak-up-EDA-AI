import {checkWireDrawing} from './sch-wire-check.mjs';
import { FLAG_GAP } from './rules.mjs';

import { hits, inside, overlap, segments, shift, textBox, touches, union } from './sch-geometry.mjs';
import { checkZones, spacing } from './sch-zones.mjs';
export * from './sch-geometry.mjs';

// A closed triangle or a retraced edge can have the same bounds as a full rectangle.
function isRectangle(corners,[x,y,u,v]){
  let length=0,twiceArea=0;
  for(const [a,b,c,d] of corners){
    if(!((a===c&&(a===x||a===u))||(b===d&&(b===y||b===v))))return false;
    length+=Math.abs(a-c)+Math.abs(b-d);
    twiceArea+=(a-x)*(d-y)-(b-y)*(c-x);
  }
  return Math.abs(length-2*(u-x+v-y))<.0001&&Math.abs(Math.abs(twiceArea)-2*(u-x)*(v-y))<.0001;
}

// Each finite edge is tested against every segment, including later bends and collinear contact.
export function frameIssues(lines,wires,flags,rules=spacing()){
  const edges=lines.flatMap(segments);
  const crossing=[],nearLine=[],openBoxes=[],boxes=[];
  for(const line of lines){
    const corners=segments(line);
    const box=union(corners.map(([x,y,a,b])=>[Math.min(x,a),Math.min(y,b),Math.max(x,a),Math.max(y,b)]));
    if(line.length<8||box[2]-box[0]<20||box[3]-box[1]<20) continue;
    if(line[0]!==line.at(-2)||line[1]!==line.at(-1)||!isRectangle(corners,box)) openBoxes.push(box);
    else boxes.push(box);
  }
  for(const w of wires) for(const s of segments(w.line)){
    if(edges.some(e=>touches(s,e))) crossing.push({net:w.net,segment:s});
  }
  for(const f of flags){
    if(edges.some(([a,b,c,d])=>{
      const t=Math.max(0,Math.min(1,((f.x-a)*(c-a)+(f.y-b)*(d-b))/((c-a)**2+(d-b)**2||1)));
      return Math.hypot(f.x-a-t*(c-a),f.y-b-t*(d-b))<rules.wire;
    })) nearLine.push([f.net,f.x,f.y]);
  }
  return {crossing,nearLine,openBoxes,boxes};
}

export function auditSheet(sheet,plan){
  const {width:W,height:H,lines,parts,wires,flags,texts}=sheet;
  if(!(W>0&&H>0)||!parts.length) throw Error('原理图尺寸或器件缺测');
  const {crossing,nearLine,openBoxes,boxes}=frameIssues(lines,wires,flags,spacing(plan));
  const closeFlags=[],dupNames=[],inTitle=[],titleOnPart=[],emptyBox=[],orphanPart=[],badTitle=[],boxOverlap=[];
  const collision=[],bodyCross=[],bodyOverlap=[],textOnWire=[],textOnFrame=[],unknown=[];
  const zonesToAvoid=plan?.keepouts??[[W*.7,0,W,H*.25]];
  const titles=texts.filter(t=>plan?plan.blocks.some(b=>b.name===t.text.trim()):!(/请|勿|注意|后续|正常使用|非必要|feedback|更新库/i.test(t.text)||
    t.text.trim().length>14||/^[A-Z0-9_+\-]+$/.test(t.text.trim())));
  const edges=lines.flatMap(segments);
  const bodies=parts.map(p=>({ref:p.ref,box:shift(p.body,p.at)}));
  for(const s of edges) if(zonesToAvoid.some(zone=>hits(s,zone))) inTitle.push(s);
  for(const b of bodies) if(zonesToAvoid.some(zone=>overlap(b.box,zone))) inTitle.push(b.ref);
  for(const [i,a] of bodies.entries())for(const b of bodies.slice(0,i)){
    if(overlap(a.box,b.box))bodyOverlap.push([a.ref,b.ref]);
  }
  for(const t of titles){
    for(const b of bodies) if(overlap(textBox(t),b.box)) titleOnPart.push([t.text,b.ref]);
    if(boxes.length&&!boxes.some(([a,,c,d])=>t.x>=a-20&&t.x<=c+20&&Math.abs(t.y-d)<=45)) badTitle.push(t.text);
  }
  for(let i=0;i<boxes.length;i++){
    const b=boxes[i];
    if(!bodies.some(p=>inside(p.box,b))) emptyBox.push(b);
    for(let j=0;j<i;j++) if(overlap(b,boxes[j])) boxOverlap.push([i,j]);
  }
  if(boxes.length) for(const p of bodies) if(!boxes.some(b=>inside(p.box,b))) orphanPart.push(p.ref);
  const labels=parts.flatMap(p=>p.labels.map(l=>({owner:p.ref,text:l.text,box:shift(l.box,p.at)})));
  for(const t of texts) labels.push({owner:'text',text:t.text,box:textBox(t)});
  const netLabels=[];
  const label=(o,fallback)=>{
    const start=labels.length;
    for(const a of o.labels??[]) labels.push({owner:o.id,text:a.text,box:textBox(a)});
    if(!o.labels?.length&&!o.hidden&&o.net){
      labels.push({owner:o.id,text:o.net,box:textBox({text:o.net,...fallback})});
      unknown.push(o.net);
    }
    for(const item of labels.slice(start))netLabels.push({...item,anchor:[fallback.x,fallback.y,fallback.x,fallback.y]});
  };
  for(const [i,f] of flags.entries()){
    label(f,{x:f.x,y:f.y});
    for(const b of flags.slice(0,i)) if(Math.hypot(f.x-b.x,f.y-b.y)<FLAG_GAP) closeFlags.push([b.net,f.net]);
  }
  for(const w of wires){
    label(w,{x:w.line[0],y:w.line[1],align:2});
    for(const s of segments(w.line)){
      for(const b of bodies) if(hits(s,[b.box[0]+.01,b.box[1]+.01,b.box[2]-.01,b.box[3]-.01])) bodyCross.push([w.net,b.ref]);
    }
    for(const f of flags) if(w.net&&w.net===f.net&&!w.hidden&&
      ((w.line[0]===f.x&&w.line[1]===f.y)||(w.line.at(-2)===f.x&&w.line.at(-1)===f.y))) dupNames.push(f.net);
  }
  const pins=parts.flatMap(p=>p.pins.map(q=>({ref:p.ref,box:shift([-5,-5,5,5],[q.x,q.y])})));
  const obstacles=[...bodies,...pins];
  const strokes=wires.map(w=>({...w,segs:segments(w.line)}));
  for(let i=0;i<labels.length;i++){
    const a=labels[i];
    for(let j=0;j<i;j++) if(overlap(a.box,labels[j].box)) collision.push([a.text,labels[j].text]);
    for(const b of obstacles) if(a.owner!==b.ref&&overlap(a.box,b.box)) collision.push([a.text,b.ref]);
    if(edges.some(s=>hits(s,a.box))) textOnFrame.push(a.text);
    for(const w of strokes) if(w.id!==a.owner&&w.net!==a.text&&w.segs.some(s=>hits(s,a.box)))
      textOnWire.push([a.text,w.net||w.id]);
    if(zonesToAvoid.some(zone=>overlap(a.box,zone))) inTitle.push(a.text);
  }
  const outside=[];
  const check=(kind,ref,box)=>{
    if(['引脚','导线','旗标','其他属性'].includes(kind)&&zonesToAvoid.some(z=>overlap(box,z,.001)))inTitle.push({kind,ref,box});
    if(!inside(box,[0,0,W,H]))outside.push({kind,ref,box});
  };
  for(const a of labels)check('标注',a.text,a.box);
  for(const a of sheet.unowned??[])check('其他属性',a.text,textBox(a));
  for(const b of bodies)check('本体',b.ref,b.box);
  for(const p of parts)for(const q of p.pins)check('引脚',p.ref+'.'+q.n,[q.x,q.y,q.x,q.y]);
  for(const f of flags)check('旗标',f.net,[f.x,f.y,f.x,f.y]);
  const stroke=(kind,ref,[x,y,u,v])=>check(kind,ref,[Math.min(x,u),Math.min(y,v),Math.max(x,u),Math.max(y,v)]);
  for(const s of edges)stroke('框线','',s);
  for(const w of strokes)for(const s of w.segs)stroke('导线',w.net||w.id,s);
  const zones=checkZones(sheet,boxes,plan,netLabels);
  const wireDrawing=checkWireDrawing(sheet,plan);
  const absent=wires.filter(w=>w.net&&!w.hidden&&!w.labels?.length).map(w=>'可见导线网名缺实际坐标 '+w.net);
  return {outside,wireDrawing,zoneIssues:zones.issues,missing:[...(sheet.missing??[]),...zones.missing,...new Set(absent)],
    boxCount:boxes.length,lineCount:lines.length,rectCount:sheet.rectCount,flagCount:flags.length,
    titleCount:titles.length,titles:titles.map(t=>t.text),inTitle,titleOnPart,closeFlags,crossing,nearLine,dupNames,
    labelCount:labels.length,pinTextBoxes:pins.length,textCollide:collision.length,collision,bodyCross,bodyOverlap,
    textOnFrame,textOnWire,estimatedNetLabels:unknown,openBoxes,boxOverlap,emptyBox,orphanPart,badTitle};
}
