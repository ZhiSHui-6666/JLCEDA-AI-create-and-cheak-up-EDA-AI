import {hits,inside,touches,shift} from './sch-geometry.mjs';
import {contentBox,inset} from './sch-zones.mjs';
import {isRail} from './sch-flow.mjs';

const eq=([a,b],[x,y])=>a===x&&b===y;
const on=(p,s)=>touches([...p,...p],s);
const ends=s=>[s.slice(0,2),s.slice(2)];
const len=([a,b,c,d])=>Math.abs(a-c)+Math.abs(b-d);
const split=(s,t)=>[[s[0],s[1],...t],[...t,s[2],s[3]]];
const dirs={left:[-1,0],right:[1,0],top:[0,1],bottom:[0,-1]};
const compact=pts=>pts.slice(1).map((p,i)=>[...pts[i],...p]).filter(len);
function* routes(a,b){
  const [x,y]=a,[u,v]=b;
  if(x===u||y===v)yield [a,b];
  else {yield [a,[u,y],b];yield [a,[x,v],b]}
  const tracks=(m,n)=>new Set([(m+n)/2,...[10,20,40,70,100].flatMap(d=>[m+d,m-d,n+d,n-d])]);
  for(const h of tracks(y,v))yield [a,[x,h],[u,h],b];
  for(const k of tracks(x,u))yield [a,[k,y],[k,v],b];
}

// Grow one rectilinear tree. A branch on a segment splits the trunk into
// explicit vertices. No retracing a branch to fake a single continuous path.
export function localTree(net,pins,{blocked,used=[]}){
  const points=pins.map(p=>[p.x,p.y]);
  if(!pins.length||new Set(points.map(String)).size!==points.length)return null;
  const build=start=>{
    let tree=[],cost=0;
    const todo=new Set(points);
    if(points.length>1)todo.delete(start);
    while(todo.size){
      let best;
      for(const a of todo){
        const dir=dirs[pins[points.indexOf(a)].s];
        const targets=new Map();
        const add=t=>targets.set(String(t),t);
        if(points.length===1){
          if(!dir)return null;
          for(const l of [20,30,40])add(a.map((v,i)=>v+dir[i]*l));
        }else if(!tree.length)add(start);
        else for(const s of tree){
          for(const t of ends(s))add(t);
          const foot=s[0]===s[2]?[s[0],a[1]]:[a[0],s[1]];
          if(on(foot,s))add(foot);
        }
        for(const t of targets.values()){
          if(best&&len([...a,...t])>=best.cost)continue;
          for(const path of routes(a,t)){
            const segs=compact(path);
            let price=segs.reduce((v,s)=>v+len(s),0)+20*(segs.length-1);
            if(!segs.length||price>=(best?.cost??Infinity))continue;
            if(segs.some((s,i)=>segs.slice(0,i).some((e,j)=>i-j>1?touches(e,s):
              (s[0]===s[2])===(e[0]===e[2]))))continue;
            if(segs.some((s,i)=>blocked(s)||tree.some(e=>touches(s,e)&&
                (i!==segs.length-1||!on(t,e)||on(s.slice(0,2),e)||ends(e).some(q=>!eq(q,t)&&on(q,s))))))continue;
            if(segs.some(s=>used.some(e=>ends(s).some(q=>on(q,e))||ends(e).some(q=>on(q,s)))))continue;
            price+=segs.reduce((v,s)=>v+used.filter(e=>touches(e,s)).length*80,0);
            if(price<(best?.cost??Infinity))best={cost:price,segs,t};
            if(price===len([...a,...t]))break;
          }
        }
      }
      if(!best)return null;
      cost+=best.cost;
      tree=tree.flatMap(s=>on(best.t,s)?split(s,best.t).filter(len):[s]).concat(best.segs);
      for(const p of todo)if(tree.some(s=>on(p,s))){
        tree=tree.flatMap(s=>on(p,s)?split(s,p).filter(len):[s]);todo.delete(p);
      }
    }
    return {net,mode:pins.length===1?'port':'local',pins:pins.map(p=>p.des+'.'+p.n),
      segs:tree,pts:tree.flatMap(ends),line:tree,cost};
  };
  return build(points[0])??build(points.at(-1));
}

// Identical solver for an offline preflight and the live router.
export function previewSignals(plan,intent){
  const issues=[],groups=[],missing=[],parts=[];
  for(const b of plan.blocks)for(const p of b.parts){
    if(!p.pinNumbers?.length||p.pinNumbers.length!==p.pins?.length){missing.push(p.ref+' pinNumbers');continue}
    const pins=p.pins.map(([x,y],i)=>{
      const n=p.pinNumbers[i],key=p.ref+'.'+n;
      if(!Object.hasOwn(intent,key))missing.push(key);
      const s=p.pinSides?.[i]??(x<p.body[0]?'left':x>p.body[2]?'right':y>p.body[3]?'top':'bottom');
      return {des:p.ref,n,x:p.at[0]+x,y:p.at[1]+y,s,net:intent[key]};
    });
    parts.push({ref:p.ref,id:p.id,b,pins});
  }
  for(const k of Object.keys(intent))if(!parts.some(p=>p.pins.some(q=>q.des+'.'+q.n===k)))missing.push(k);
  if(missing.length)return {issues,missing,groups};
  for(const b of plan.blocks){
    const pins=parts.filter(p=>p.b===b).flatMap(p=>p.pins);
    const region=inset(contentBox(b.box,plan.title),plan.clearance.wire);
    const obstacles=b.parts.flatMap(p=>[inset(shift(p.body,p.at),.01),...p.labels.map(l=>shift(l.box,p.at))]);
    const used=[];
    for(const net of signalOrder(pins,plan)){
      const subset=pins.filter(p=>p.net===net);
      const blocked=s=>ends(s).some(q=>!inside([...q,...q],region))||obstacles.some(box=>hits(s,box))||
        pins.some(p=>p.net!==net&&on([p.x,p.y],s));
      const g=localTree(net,subset,{blocked,used});
      if(!g){issues.push({code:'模块信号无可行走廊，调整位置或朝向',block:b.name,net,refs:subset.map(p=>p.des)});continue}
      used.push(...g.segs);groups.push({...g,block:b.name});
    }
  }
  return {issues,missing,groups,parts};
}

export function signalOrder(pins,plan){
  const path=new Set(plan?.blocks.flatMap(b=>b.mainPath??[])??[]);
  const rank=new Map();
  for(const p of pins)if(p.net&&!isRail(p.net,plan))
    rank.set(p.net,(rank.get(p.net)??0)+1+(path.has(p.des)?1000:0));
  return [...rank.keys()].sort((a,b)=>rank.get(b)-rank.get(a)||a.localeCompare(b));
}
