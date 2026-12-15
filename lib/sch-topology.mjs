import {isRail} from './sch-flow.mjs';
import {union,shift} from './sch-geometry.mjs';

const directions={left:[-1,0],right:[1,0],bottom:[0,-1],top:[0,1]};
const width=b=>b[2]-b[0],height=b=>b[3]-b[1];
const mapParts=b=>new Map(b.parts.map(p=>[p.ref,p]));
export function checkTopologyInput(b){
  const parts=mapParts(b),path=b.mainPath??[];
  if(!Array.isArray(path)||path.length===1||new Set(path).size!==path.length||path.some(r=>!parts.has(r)))
    throw Error('mainPath 需为同区有序位号，不能重复 '+b.name);
  if(b.requiredNets!=null&&(!Array.isArray(b.requiredNets)||b.requiredNets.some(n=>typeof n!=='string'||!n.trim())))
    throw Error('requiredNets 需为本区关键网络名数组 '+b.name);
  if(b.pathReason!=null&&typeof b.pathReason!=='string')throw Error('pathReason 应说明多支路结构');
  for(const p of b.parts){
    if(p.pinNumbers&&(!Array.isArray(p.pinNumbers)||p.pinNumbers.length!==p.pins?.length||
       new Set(p.pinNumbers.map(String)).size!==p.pinNumbers.length||p.pinNumbers.some(n=>n==null||!String(n).trim())))
      throw Error('pinNumbers 与 pins 必须一一对应 '+p.ref);
    if(p.pinSides&&(!Array.isArray(p.pinSides)||p.pinSides.length!==p.pins?.length||p.pinSides.some(s=>!Object.hasOwn(directions,s))))
      throw Error('pinSides 与 pins 必须一一对应 '+p.ref);
    if(p.near!=null||p.side!=null||p.maxDistance!=null){
      if(!parts.has(p.near)||p.near===p.ref||parts.get(p.near).near||path.includes(p.ref)||
        !Object.hasOwn(directions,p.side)||(p.maxDistance!=null&&!(Number.isFinite(p.maxDistance)&&p.maxDistance>0)))
        throw Error('外围器件需有效的同区 near 锚点、side 方向和可选正数 maxDistance '+p.ref);
    }
  }
}

function sharedPins(a,b,plan,intent){
  if(!intent)return null;
  const pairs=[];
  for(const [i,n] of (a.pinNumbers??[]).entries()){
    const net=intent[a.ref+'.'+n];
    if(!net||isRail(net,plan))continue;
    for(const [j,m] of (b.pinNumbers??[]).entries())if(net===intent[b.ref+'.'+m])
      pairs.push([a.pins[i],b.pins[j]]);
  }
  return pairs.sort(([u,v],[x,y])=>(x[0]-y[0])-(u[0]-v[0]))[0];
}

export function pathTargets(b,region,scale,goals,plan,intent){
  const parts=mapParts(b),path=(b.mainPath??[]).map(k=>parts.get(k));
  if(path.length<2)return;
  const rows=[0];
  for(let i=1;i<path.length;i++){
    const pins=sharedPins(path[i-1],path[i],plan,intent);
    rows.push(rows[i-1]+(pins?pins[0][1]-pins[1][1]:0));
  }
  const midY=(region[1]+region[3]-Math.max(...rows)-Math.min(...rows))/2;
  const dx=width(region)*.72*scale/(path.length-1);
  for(const [i,p] of path.entries())
    goals.set(p.ref,[(region[0]+region[2])/2+dx*(i-(path.length-1)/2),midY+rows[i]]);
}

export function branchTarget(p,b,plan,intent,scale){
  const anchor=b.parts.find(q=>q.ref===p.near),dir=directions[p.side];
  const pins=sharedPins(anchor,p,plan,intent);
  const axis=dir[0]?0:1,other=1-axis;
  const gap=Math.max(plan.gap+20,40)*scale;
  const step=dir[axis]>0?anchor.body[axis+2]-p.body[axis]+gap:anchor.body[axis]-p.body[axis+2]-gap;
  const at=[...anchor.at];
  at[axis]+=step;
  if(pins)at[other]+=pins[0][other]-pins[1][other];
  return at;
}

export function moduleMetrics(b,title,pattern){
  const path=b.mainPath??[],parts=mapParts(b),issues=[],warnings=[];
  for(let i=1;i<path.length;i++){
    if(parts.get(path[i-1]).at[0]>=parts.get(path[i]).at[0])
      issues.push({code:'主链次序反向或同列',refs:path.slice(i-1,i+1)});
  }
  for(const p of b.parts.filter(q=>q.near)){
    const a=parts.get(p.near),[dx,dy]=p.at.map((v,i)=>v-a.at[i]),[u,v]=directions[p.side];
    if(dx*u+dy*v<=0)issues.push({code:'外围器件偏离指定方向',refs:[p.ref,p.near]});
    if(Math.abs(dx)+Math.abs(dy)>p.maxDistance)issues.push({code:'外围器件超出指定距离',refs:[p.ref,p.near]});
  }
  const boxes=b.parts.map(p=>shift(p.body,p.at)),box=union(boxes);
  const filled=boxes.reduce((n,q)=>n+width(q)*height(q),0);
  const span=width(box)*height(box);
  const available=width(b.box)*(height(b.box)-title);
  const pct=x=>Math.round(1000*x)/10;
  const coverage=available>0?pct(span/available):null;
  const density=pct(filled/span);
  if(b.parts.length>=4){
    if(coverage<15)warnings.push(b.name+' 器件集中在小角落，复核分区尺度');
    if(density<3)warnings.push(b.name+' 器件分散，复核相邻支路与留白');
  }
  // Compare the direction and relative length of mapped offsets after
  // centering and normalizing the entire module by one isotropic scale.
  const mapped=b.parts.filter(p=>p.from&&pattern?.has(p.from));
  const normalized=points=>{
    const center=[0,1].map(k=>points.reduce((s,p)=>s+p[k],0)/points.length);
    const v=points.flatMap(p=>p.map((x,k)=>x-center[k])),norm=Math.hypot(...v);
    return norm?v.map(x=>x/norm):null;
  };
  let similarity=null;
  if(mapped.length>=2){
    const a=normalized(mapped.map(p=>p.at)),c=normalized(mapped.map(p=>pattern.get(p.from).pos));
    if(a&&c)similarity=pct(1-Math.hypot(...a.map((v,i)=>v-c[i]))/2);
  }
  return {issues,warnings,metrics:{block:b.name,coverage,density,similarity,mapped:mapped.length}};
}
