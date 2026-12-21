// Profile matching is independent of net names, user module grouping and measureOnly.
import {readFileSync} from 'node:fs';
const rules=JSON.parse(readFileSync(new URL('./pcb-device-rules.json',import.meta.url),'utf8'));
const part=v=>String(v??'').trim().toUpperCase();
const text=v=>typeof v==='string'&&v.trim().length>0;
const mm=v=>+(v*.0254).toFixed(5);

// Orthogonal rectangles, capsules and circles are boxes dilated by a disk.
// Return the clearance between the two copper shapes, not their centres.
function core(p){
  const [shape,w,h,r]=p.Pad??[];
  if(![p.X,p.Y,p.Rotation,w,h].every(Number.isFinite)||Math.min(w,h)<=0||
    p.Rotation%90!==0||!(shape==='RECT'&&!r||shape==='OVAL'||shape==='ELLIPSE'&&w===h))return;
  const radius=shape==='RECT'?0:Math.min(w,h)/2;
  const [x,y]=p.Rotation%180?[h,w]:[w,h];
  return [x/2-radius,y/2-radius,radius];
}
export function edgeMil(a,b){
  const u=core(a),v=core(b);
  if(!u||!v)return null;
  return Math.max(0, Math.hypot(Math.max(0,Math.abs(a.X-b.X)-u[0]-v[0]),
    Math.max(0,Math.abs(a.Y-b.Y)-u[1]-v[1]))-u[2]-v[2]);
}

export function checkDevices(b,q,r,owners){
  const pads=new Map(b.Component.map(c=>[c.Designator,[]]));
  for(const p of b.Pad)pads.get(owners.get(p.id)?.ref)?.push(p);
  const capData=q.capacitors??{};
  if(!capData||typeof capData!=='object'||Array.isArray(capData))throw Error('capacitors 需为按位号索引的对象');
  const profileHits=[];
  r.deviceChecks=profileHits;
  for(const c of b.Component){
    const ref=c.Designator, mpn=part(c.ManufacturerId);
    if(!mpn&&/^U\d/i.test(ref))r.missing.push('缺少 IC 厂商型号，无法匹配手册 '+ref);
    const rule=rules.find(x=>x.mpns.includes(mpn));
    if(!rule)continue;
    const pin=num=>{
      const matches=pads.get(ref).filter(p=>String(p.PadNumber)===num);
      if(matches.length!==1||!text(matches[0].Net)){
        r.missing.push('缺少唯一有效引脚 '+ref+'.'+num);return;
      }
      return matches[0];
    };
    const report={ref,mpn,family:rule.family,source:rule.source,sections:rule.sections,
      review:rule.review,connections:[],bypass:[]};
    profileHits.push(report);
    const [vin,gnd]=rule.supply.map(pin);
    if(!vin||!gnd)continue;
    if(vin.Net===gnd.Net){
      r.issues.push({code:'SUPPLY_SHORT',ref,net:vin.Net});continue;
    }
    for(const cap of b.Component){
      const name=cap.Designator;
      if(!/^C\d/i.test(name)&&!Object.hasOwn(capData,name))continue;
      const ps=pads.get(name);
      const hot=ps.find(p=>p.Net===vin.Net),cold=ps.find(p=>p.Net===gnd.Net);
      if(ps.length!==2||!hot||!cold)continue;
      const a=edgeMil(vin,hot),z=edgeMil(gnd,cold),spec=capData[name];
      // A plated through pad also presents copper on the top layer. Its
      // location is measurable even if the part is not a ceramic bypass.
      if(a===null||z===null||![vin.Layer,12].includes(hot.Layer)||![gnd.Layer,12].includes(cold.Layer)){
        report.bypass.push({capacitor:name,unmeasured:true});continue;
      }
      const check={capacitor:name,vinEdgeMm:mm(a),groundEdgeMm:mm(z)};
      if(rule.bypass){
        const {limitMm,minimumUf,dielectrics}=rule.bypass;
        check.inRange=Math.max(a,z)*.0254<=limitMm+1e-9;
        check.verified=!!(spec&&text(spec.evidence)&&text(spec.mpn)&&part(spec.mpn)===part(cap.ManufacturerId)&&
          Number.isFinite(spec.uF)&&spec.uF>=minimumUf&&dielectrics.includes(part(spec.dielectric)));
      }
      report.bypass.push(check);
    }
    report.bypass.sort((a,b)=>Math.max(a.vinEdgeMm??Infinity,a.groundEdgeMm??Infinity)-
      Math.max(b.vinEdgeMm??Infinity,b.groundEdgeMm??Infinity));
    if(!report.bypass.length)r.missing.push('未找到跨供电脚的旁路电容 '+ref);
    if(rule.bypass){
      const facts={ref,limitMm:rule.bypass.limitMm,nearest:report.bypass[0],source:rule.source};
      if(report.bypass.length&&!report.bypass.some(x=>x.inRange||x.unmeasured))
        r.issues.push({code:'BYPASS_GAP',...facts});
      else if(!report.bypass.some(x=>x.inRange&&x.verified))
        r.missing.push(ref+' 缺少同时满足两端距离和陶瓷规格的电容证据，检查 quality.capacitors 和真实焊盘');
    }else r.warnings.push({code:'REVIEW_BYPASS',ref,nearest:report.bypass[0],source:rule.source});
    for(const [num,role] of Object.entries(rule.local)){
      const p=pin(num);
      if(!p)continue;
      const net=p.Net,count=b.Via.filter(v=>v.Net===net).length;
      const limit=q.nets?.[net];
      const fact={ref,pin:num,role,net,vias:count};
      report.connections.push(fact);
      // Zero vias is a routing preference for these local nets, not a vendor rating.
      if(count&&!(Number.isSafeInteger(limit?.maxVias)&&limit.maxVias>=0&&text(limit.evidence)))
        r.issues.push({code:'LOCAL_VIA_BUDGET',...fact,defaultMax:0});
    }
  }
}
