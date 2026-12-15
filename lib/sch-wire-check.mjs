import {segments,inside,overlap,textBox,shift,hits,validBox} from './sch-geometry.mjs';
import {contentBox,inset,spacing,titleZone} from './sch-zones.mjs';

// The 4.1 canvas may return a flat sequence of independent x1,y1,x2,y2
// records, each with the endpoints sorted by the editor. Do not apply this
// decoder to Source.add input, polygons or ordinary offline polylines.
export function canvasWires(raw){
  return raw.flatMap(w=>{
    const p=w.line;
    if(!Array.isArray(p)||!p.length)throw Error('空导线 '+w.id);
    let rows;
    if(Array.isArray(p[0]))rows=p.every(pair=>pair.length===2)?[p.flat()]:p;
    else if(p.length%4===0&&p.every((v,i)=>i%4!==0||v===p[i+2]||p[i+1]===p[i+3]))
      rows=Array.from({length:p.length/4},(_,i)=>p.slice(4*i,4*i+4));
    else rows=[p];
    return rows.flatMap(segments).map((line,i)=>i?{...w,line,labels:[],hidden:true}:{...w,line});
  });
}

const segmentId=([x,y,u,v])=>[[x,y],[u,v]].sort().join('/');
// Split collinear overlaps at every original end before removing retraces.
// This operates on an in-memory plan only. It never deletes a live wire.
export function uniqueBranches(points){
  const out=new Map();
  for(const s of segments(points.flat())){
    const [x,y,u,v]=s;
    if(x!==u&&y!==v)throw Error('计划存在非正交走线');
    if(x===u&&y===v)continue;
    const axis=x===u?1:0;
    const sorted=points.filter(([a,b])=>a>=Math.min(x,u)&&a<=Math.max(x,u)&&b>=Math.min(y,v)&&b<=Math.max(y,v))
      .sort((a,b)=>a[axis]-b[axis]);
    for(let i=1;i<sorted.length;i++){
      const seg=[...sorted[i-1],...sorted[i]];
      if(seg[axis]!==seg[axis+2])out.set(segmentId(seg),seg);
    }
  }
  return [...out.values()];
}

const distance=([x,y,u,v])=>Math.abs(x-u)+Math.abs(y-v);
export function checkSvg(wires,svg){
  // Match wire primitives only. Do not evaluate scripts or dereference SVG content.
  const expected=[],actual=[];
  for(const w of wires)for(const s of segments(w.line))expected.push(w.id+' '+segmentId(s));
  const parents=[];
  let unsupported=false;
  for(const [tag] of svg.replace(/<!--[\s\S]*?-->/g,'').matchAll(/<\/?(?:svg|g|polyline)\b[^>]*>/gi)){
    const transformed=/\btransform\s*(?:=|:)/i.test(tag);
    if(!/^<polyline\b/i.test(tag)){
      if(/^<\//.test(tag))parents.pop();
      else if(!/\/>$/.test(tag))parents.push(transformed);
      continue;
    }
    const attr=k=>tag.match(new RegExp('\\s'+k+'\\s*=\\s*["\\x27]([^"\\x27]+)["\\x27]'))?.[1];
    if(attr('c_partid')!=='wire')continue;
    const id=attr('data-group-id'),points=attr('points');
    if(!id||!points||transformed||parents.some(Boolean)){unsupported=true;continue}
    for(const s of segments(points.trim().split(/[\s,]+/).map(Number)))actual.push(id+' '+segmentId(s.map((v,i)=>i%2?-v:v)));
  }
  const diff=new Map();
  for(const key of expected)diff.set(key,(diff.get(key)??0)+1);
  for(const key of actual)diff.set(key,(diff.get(key)??0)-1);
  const differences=[...diff].filter(([,count])=>count);
  return {ok:!unsupported&&actual.length>0&&!differences.length,captured:expected.length,exported:actual.length,
    reason:unsupported?'SVG 导线分组、坐标或父级变换不可确认':undefined,differences:differences.slice(0,8)};
}

// Aggregate positive-length collinear overlaps. A shared end alone is a legal branch.
function partialRetraces(lines){
  const axes=new Map(),overlaps=[];
  for(const [x,y,u,v] of lines){
    if(x!==u&&y!==v)continue;
    const vertical=x===u,key=vertical?'x'+x:'y'+y;
    if(!axes.has(key))axes.set(key,[]);
    const a=vertical?y:x,b=vertical?v:u;
    axes.get(key).push([Math.min(a,b),Math.max(a,b)]);
  }
  for(const [key,spans] of axes){
    const k=Number(key.slice(1));
    let end=-Infinity;
    for(const [a,b] of spans.sort((p,q)=>p[0]-q[0])){
      const t=Math.min(b,end);
      if(a<t)overlaps.push(key[0]==='x'?[k,a,k,t]:[a,k,t,k]);
      end=Math.max(end,b);
    }
  }
  return overlaps;
}

export function checkWireDrawing(sheet,plan){
  const groups=new Map(),overprints=[],retraced=[],detours=[],pinContacts=[];
  const obstacles=sheet.parts.flatMap(p=>[shift(p.body,p.at),...p.labels.map(l=>shift(l.box,p.at))]);
  for(const p of sheet.parts)for(const pin of p.pins??[])obstacles.push(shift([-5,-5,5,5],[pin.x,pin.y]));
  for(const o of [...sheet.texts,...(sheet.unowned??[]),...[...sheet.flags,...sheet.wires].flatMap(w=>w.labels??[])])
    obstacles.push(textBox(o));
  for(const w of sheet.wires){
    if(!groups.has(w.id))groups.set(w.id,{net:w.net,unique:new Map(),labels:[],duplicates:0});
    const g=groups.get(w.id);
    g.labels.push(...(w.labels??[]));
    for(const s of segments(w.line)){
      const key=segmentId(s);
      if(!distance(s))continue;
      if(g.unique.has(key))g.duplicates++;
      g.unique.set(key,s);
    }
  }
  const strokes=[...groups.values()].flatMap(g=>[...g.unique.values()]);
  const page=[0,0,sheet.width,sheet.height],edges=sheet.lines.flatMap(segments);
  const rules=spacing(plan),keepouts=plan?.keepouts??[titleZone(page)];
  const boxes=sheet.lines.filter(l=>l.length>=10&&l[0]===l.at(-2)&&l[1]===l.at(-1)).map(l=>{
    const xs=l.filter((_,i)=>i%2===0),ys=l.filter((_,i)=>i%2);
    return [Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)];
  });
  const point=(x,y)=>[x,y,x,y];
  const suggest=(a,lines)=>{
    const frame=(plan?.blocks?.map(b=>b.box)??boxes).find(b=>inside(point(a.x,a.y),b));
    if(!frame&&(plan?.blocks?.length||boxes.length))return null;
    const block=frame?inset(contentBox(frame,plan?.title??35),rules.label):page;
    const order=lines.toSorted((u,v)=>distance(v)-distance(u));
    for(const [x,y,u,v] of order)for(const f of [.5,.25,.75])for(const d of [12,-12,20,-20,30,-30]){
      const next={...a,x:x+(u-x)*f+(x===u?d:0),y:y+(v-y)*f+(y===v?d:0)};
      const box=textBox(next);
      if(inside(box,block)&&inside(box,page)&&!keepouts.some(b=>overlap(box,b,rules.keepout))&&!obstacles.some(b=>overlap(box,b,2))&&
        !edges.some(s=>hits(s,box))&&!strokes.some(s=>hits(s,box))){
        obstacles.push(box);return [next.x,next.y];
      }
    }
    return null;
  };
  for(const [id,g] of groups){
    const lines=[...g.unique.values()],net=g.net;
    const partial=partialRetraces(lines);
    if(g.duplicates||partial.length)retraced.push({id,net,duplicates:g.duplicates,partial});
    for(const a of g.labels){
      const box=textBox(a);
      // Ignore contact at the outside edge of the estimated text envelope.
      const ink=box.map((v,i)=>v+(i<2?1:-1)*Math.min(2,a.size*.18||2));
      if(validBox(ink)&&lines.some(s=>hits(s,ink)))overprints.push({id,net,text:a.text,
        at:[a.x,a.y],suggestedAnchor:suggest(a,lines)});
    }
    if(lines.length<2)continue;
    const points=lines.flatMap(([x,y,u,v])=>[[x,y],[u,v]]);
    const span=[0,1].reduce((n,i)=>n+Math.max(...points.map(p=>p[i]))-Math.min(...points.map(p=>p[i])),0);
    const length=lines.reduce((n,s)=>n+distance(s),0)-partial.reduce((n,s)=>n+distance(s),0);
    if(span&&length>1.8*span&&length-span>=80)
      detours.push({id,net,length,span,detail:'复核支路是否可共用短主干，保留必要分支'});
  }
  for(const a of sheet.unowned??[]){
    if(!['Pin Name','Pin Number'].includes(a.key))continue;
    const box=textBox(a).map((v,i)=>v+(i<2?1:-1)*2);
    if(validBox(box)&&strokes.some(s=>hits(s,box)))pinContacts.push({text:a.text,at:[a.x,a.y]});
  }
  return {groups:groups.size,overprints,retraced,detours,pinContacts};
}
