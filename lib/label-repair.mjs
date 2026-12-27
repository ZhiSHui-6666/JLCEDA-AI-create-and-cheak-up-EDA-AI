import {auditSheet} from './sch-visual.mjs';
import {textBox} from './sch-geometry.mjs';

// Offline trial for a single dense symbol with horizontal terminal wires.
// Never reassign a net or synthesize hidden labels. A preview cannot be written by this module.
export function trialLabels(sheet,layout){
  const baseline=auditSheet(sheet,layout),drawing=baseline.wireDrawing;
  const scope=[...drawing.detached,...drawing.overprints];
  const manual={status:'LOCAL_REPAIR',issues:scope.map(({id,net,code,suggestedAnchor})=>({id,net,code,suggestedAnchor})),
    next:'保留所属 ID，按引脚行局部延长或分列。在相邻区域腾出空间，按实际坐标重验。'};
  if(!scope.length)return {status:'NO_CHANGE'};
  const p=sheet.parts[0],block=layout.blocks?.[0];
  if(sheet.parts.length!==1||p.locked||p.primitiveLock||sheet.flags.length||layout.blocks?.length!==1||
     !block?.box||!sheet.wires.length||sheet.wires.length!==new Set(sheet.wires.map(w=>w.id)).size)return manual;
  const stubs=[];
  for(const [index,w] of sheet.wires.entries()){
    const [x,y,u,v]=w.line;
    if(w.line.length!==4||y!==v||w.hidden||w.labels?.length!==1||w.labels[0].text!==w.net)return manual;
    const pins=p.pins.filter(q=>q.y===y&&(q.x===x||q.x===u));
    if(pins.length!==1)return manual;
    const pin=pins[0],side=Math.sign((pin.x===x?u:x)-pin.x);
    if(!side||pin.side!==(side<0?'left':'right'))return manual;
    const [l,,r]=textBox({...w.labels[0],angle:0});
    stubs.push({index,x:pin.x,y,side,width:r-l,size:w.labels[0].size??12});
  }
  const step=Math.ceil((Math.max(...stubs.map(a=>a.width))+8)/10)*10;
  const middle=Math.round(((block.box[0]+block.box[2])/2-p.at[0])/10)*10;
  for(const dx of new Set([0,middle])){
    if(dx&&block.parts?.some(a=>a.locked||a.fixed))continue;
    const preview=structuredClone(sheet),plan=structuredClone(layout);
    const part=preview.parts[0];
    part.at[0]+=dx;
    for(const a of part.pins)a.x+=dx;
    for(const a of preview.unowned??[])if(['Pin Name','Pin Number'].includes(a.key))a.x+=dx;
    for(const a of plan.blocks[0].parts)if(a.ref===part.ref)a.at[0]+=dx;
    const placed=[],changes=[];
    for(const stub of stubs.sort((a,b)=>b.y-a.y)){
      const {index,x,y,side,size}=stub,w=preview.wires[index];
      const adjacent=placed.filter(v=>v.side===side&&Math.abs(v.y-y)<(v.size+size)/2+2);
      let lane=0;
      while(adjacent.some(v=>v.lane===lane))lane++;
      placed.push({...stub,lane});
      const end=x+dx+side*(20+step*lane);
      w.line=[x+dx,y,end,y];
      Object.assign(w.labels[0],{align:side<0?8:2,angle:0,x:end+3*side,y});
      changes.push({id:w.id,net:w.net,line:w.line,label:w.labels[0]});
    }
    const verified=auditSheet(preview,plan),wd=verified.wireDrawing;
    const failures=['outside','collision','textOnWire','textOnFrame','bodyCross','zoneIssues','missing','inTitle','crossing']
      .filter(k=>verified[k]?.length);
    if(wd.overprints.length||wd.detached.length||wd.retraced.length||failures.length){
      manual.rejected={dx,failures:failures.map(k=>[k,verified[k][0]]),overprints:wd.overprints[0],detached:wd.detached[0]};continue;
    }
    return {status:'PREVIEW_ONLY',target:sheet.target,part:part.ref,dx,changes,preview,plan,
      proof:{detached:wd.detached.length,collisions:verified.textCollide,overprints:wd.overprints.length},
      next:'只读几何候选。现场先核锁定状态和单件样本，按 ID 原位修改，回读引脚、网表和导出。'};
  }
  return manual;
}
