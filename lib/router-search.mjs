import {expanded,profile,hitsCurve} from './router-geometry.mjs';
// Inner layers require the stack-checked offline planner. JSON cannot grant these roles.
export const verifiedLayers=Symbol('verifiedSignalLayers');
const finite = x=>Number.isFinite(x);
const point = p=>Array.isArray(p)&&p.length===2&&p.every(finite);
const rect = r=>Array.isArray(r)&&r.length===4&&r.every(finite)&&r[2]>r[0]&&r[3]>r[1];
const distance = (a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const expand = ([x,y,u,v],m)=>[x-m,y-m,u+m,v+m];
const inside = ([x,y],[x0,y0,x1,y1])=>x>=x0&&x<=x1&&y>=y0&&y<=y1;
const fits = (a,b)=>inside(a.slice(0,2),b)&&inside(a.slice(2),b);
const intersects = (a,b)=>a[0]<=b[2]&&a[1]<=b[3]&&b[0]<=a[2]&&b[1]<=a[3];
export const common = p=>{
  if(p.unit!=='mil'||!rect(p.bounds)||!finite(p.clearance)||p.clearance<0||!Array.isArray(p.obstacles)||
    !p.obstacles.every(o=>rect(o.box)&&(o.layer===undefined||Number.isInteger(o.layer))))
    throw Error('需明确 mil、矩形 bounds、clearance 与 obstacles[].box');
};
// Segment vs closed rectangle, including the space between grid points.
export function crosses(a,b,box){
  if(box[profile])return hitsCurve(a,b,box[profile]);
  let lo=0,hi=1;
  for(let i=0;i<2;i++){
    const d=b[i]-a[i];
    if(!d){if(a[i]<box[i]||a[i]>box[i+2]) return false;continue;}
    const t=(box[i]-a[i])/d,u=(box[i+2]-a[i])/d;
    lo=Math.max(lo,Math.min(t,u));hi=Math.min(hi,Math.max(t,u));
    if(lo>hi) return false;
  }
  return true;
}

export class Queue {
  a=[];
  push(v){
    let i=this.a.length;
    while(i&&this.a[(i-1)>>1].f>v.f){
      this.a[i]=this.a[(i-1)>>1];i=(i-1)>>1;
    }
    this.a[i]=v;
  }
  pop(){
    const first=this.a[0],v=this.a.pop();
    if(this.a.length){
      let i=0;
      while(i*2+1<this.a.length){
        let j=i*2+1;
        if(j+1<this.a.length&&this.a[j+1].f<this.a[j].f) j++;
        if(this.a[j].f>=v.f) break;
        this.a[i]=this.a[j];i=j;
      }
      this.a[i]=v;
    }
    return first;
  }
}
const dirs=[[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1],[0,-1],[1,-1]];
const turn=(d,e)=>d===-1?0:Math.min(Math.abs(d-e),8-Math.abs(d-e));
export const octile=([x,y],[u,v])=>Math.max(Math.abs(x-u),Math.abs(y-v))+(Math.SQRT2-1)*Math.min(Math.abs(x-u),Math.abs(y-v));

// Cache a conservative list of possible obstacles per horizontal strip.
// A test segment may cross two strips. Always do the exact segment check.
function collisionIndex(walls,grid){
  const step=grid*8,cache=new Map();
  const hit=(a,b,o)=>(o.layer===undefined||o.layer===a[2]||o.layer===12)&&crosses(a,b,o.box);
  return (a,b)=>{
    const l=Math.floor(Math.min(a[1],b[1])/step),h=Math.floor(Math.max(a[1],b[1])/step);
    if(walls.length<24||h-l>1||!Number.isSafeInteger(l)||!Number.isSafeInteger(h))
      return walls.some(o=>hit(a,b,o));
    for(let i=l;i<=h;i++){
      if(!cache.has(i)){
        if(cache.size>=512)cache.clear();
        cache.set(i,walls.filter(o=>Math.floor(o.box[1]/step)<=i&&Math.floor(o.box[3]/step)>=i));
      }
      if(cache.get(i).some(o=>hit(a,b,o)))return true;
    }
    return false;
  };
}

export function prepare(p){
  common(p);
  if(p.maxVias!==undefined&&(!Number.isSafeInteger(p.maxVias)||p.maxVias<0))
    throw Error('maxVias 需为非负整数');
  const {layers,start,end,grid,width,via,bendCost=grid,maxStates=50000}=p;
  const valid=q=>Array.isArray(q)&&q.length===3&&point(q.slice(0,2))&&layers.includes(q[2]);
  if(!Array.isArray(layers)||!layers.length||layers.length>32||new Set(layers).size!==layers.length||
     !layers.every(l=>(p[verifiedLayers]??[1,2]).includes(l))||!valid(start)||!valid(end)||
     typeof p.net!=='string'||!p.net.trim()||![grid,width].every(x=>finite(x)&&x>0)||!finite(bendCost)||bendCost<0||
     !Number.isInteger(maxStates)||maxStates<1||maxStates>200000||
     (layers.length>1&&(!via||![via.cost,via.diameter,via.hole].every(v=>finite(v)&&v>0)||via.diameter<=via.hole)))
    throw Error('需网名、起终点、已验证信号层、网格、线宽及跨层孔规格与代价');
  const margin=width/2+p.clearance;
  if(layers.length>1&&(!Array.isArray(p.viaKeepouts)||!p.viaKeepouts.length||!p.viaKeepouts.every(rect)))
    return {status:'BLOCKED',reason:'跨层寻路须提供 viaKeepouts，包含起终点、同网焊盘与阻焊开窗'};
  if(start[2]===end[2]&&distance(start,end)<1e-9)
    return {status:'BLOCKED',reason:'端点重合，先确认是否已经连通'};
  if(start[2]!==end[2]&&p.maxVias===0)
    return {status:'BLOCKED',reason:'换层预算不足'};
  const bounds=expand(p.bounds,-margin);
  const walls=p.obstacles.map(o=>({...o,box:expanded(o.box,margin)}));
  const collides=collisionIndex(walls,grid);
  const legal=(a,b)=>inside(b,bounds)&&!collides(a,b);
  if(!legal(start,start)||!legal(end,end)) return {status:'BLOCKED',reason:'端点超界或被障碍覆盖'};
  const m=via?.diameter/2+p.clearance;
  const forbidden=layers.length>1?collisionIndex([...p.obstacles.map(o=>o.box),...p.viaKeepouts].map(box=>({box:expanded(box,m)})),grid):null;
  const jump=node=>{
    const a=node.a;
    if(!inside(a,expand(p.bounds,-m))||forbidden(a,a)||distance(a,start)<=m||distance(a,end)<=m)return false;
    for(let t=node;t.prev;t=t.prev)if(t.a[2]!==t.prev.a[2]&&distance(t.a,a)<=via.diameter+p.clearance)return false;
    return true;
  };
  return {legal,jump};
}

// Fast path for a pair entering a straight channel from two parallel rows.
export const pairedSearch=Symbol('simultaneous lane');
export const matchPath=Symbol('validated follower');
export const entryShift=Symbol('joint-entry');
export function route(p){
  const setup=prepare(p);
  if(setup.status)return setup;
  const {layers,start,end,grid,width,via,bendCost=grid,maxStates=50000}=p;
  let {legal,jump}=setup;
  // A parallel pair must fit both swept envelopes on each step. A blocked mate
  // rejects the transition during search, before any shadow segment exists.
  if(p[pairedSearch]){
    const other=p[pairedSearch],peer=prepare({...other,grid,layers,maxStates});
    if(peer.status)return peer;
    const dx=other.start[0]-start[0],dy=other.start[1]-start[1];
    const offset=([x,y,l])=>[x+dx,y+dy,l];
    const first=legal;
    legal=(a,b)=>first(a,b)&&peer.legal(offset(a),offset(b))&&
      !hitsCurve(a,b,[a[0]+dx,a[1]+dy,b[0]+dx,b[1]+dy,Math.max(0,width+p.clearance-1e-6)]);
    // Both centres must fit a legal through-via at the same route station.
    const firstJump=jump, pitch=Math.hypot(dx,dy);
    jump=node=>{
      if(!via||!(pitch<=other.maxViaOffsetMil&&pitch>=via.diameter+p.clearance)||!firstJump(node))return false;
      // Both tracks are translations. Prior same-track via distances are identical.
      // Cross-track checks are repeated on the follower against the shadow copper.
      return peer.jump({a:offset(node.a)});
    };
  }
  if(p[matchPath]){
    const points=p[matchPath];
    const vias=[];
    let prev;
    const blocked=points.length>maxStates||points.some((q,i)=>{
      if(!layers.includes(q[2]))return true;
      if(i&&prev.a[2]!==q[2]){
        if(i===1||i===points.length-1||!via||vias.length>=(p.maxVias??Infinity)||
           distance(prev.a,q)>1e-6||prev.prev?.a[2]!==prev.a[2]||!jump(prev)||!legal(q,q))return true;
        vias.push(q.slice(0,2));
      }else if(!legal(i?prev.a:q,q))return true;
      prev={a:q,prev};
      return false;
    });
    if(blocked||points[0][2]!==start[2]||points.at(-1)[2]!==end[2]||
       distance(points[0],start)>1e-6||distance(points.at(-1),end)>1e-6)
      return {status:'BLOCKED',reason:'PAIR_FOLLOW 对侧通道受阻',expanded:Math.min(points.length,maxStates)};
    return {status:'PREVIEW',unit:'mil',net:p.net,width,points,vias,via:vias.length?via:undefined,method:'paired-track',
      lengthMil:points.slice(1).reduce((n,q,i)=>n+distance(points[i],q),0),expanded:points.length};
  }
  const shift=p[entryShift];
  if(Number.isFinite(shift)&&shift!==0&&start[2]===end[2]&&maxStates>=3){
    const axis=start[1]===end[1]?0:start[0]===end[0]?1:-1;
    if(axis>=0&&Math.abs(end[axis]-start[axis])>2*Math.abs(shift)){
      const a=[...start],z=[...end],d=Math.sign(end[axis]-start[axis])*Math.abs(shift);
      a[axis]+=d;z[axis]-=d;a[1-axis]+=shift;z[1-axis]+=shift;
      if(legal(start,a)&&legal(a,z)&&legal(z,end))
        return {status:'PREVIEW',unit:'mil',net:p.net,width,points:[start,a,z,end],vias:[],
          method:'paired-entry',lengthMil:distance(start,a)+distance(a,z)+distance(z,end),expanded:3};
    }
  }
  const open=new Queue(), best=new Map();
  function put(i,j,l,d,g,prev){
    const spent=prev?prev.spent+Number(l!==prev.a[2]):0;
    if(p.maxVias!==undefined&&spent+Number(l!==end[2])>p.maxVias)return;
    const key=(p.maxVias===undefined?[i,j,l,d]:[i,j,l,d,spent]).join(',');
    if((best.get(key)??Infinity)<=g) return;
    const a=[start[0]+grid*i,start[1]+grid*j,l];
    best.set(key,g);
    open.push({key,i,j,a,d,g,prev,spent,f:g+octile(a,end)+(l===end[2]?0:via.cost)});
  }
  put(0,0,start[2],-1,0,null);
  let count=0;
  while(open.a.length&&count<maxStates){
    if((count&127)===0&&performance.now()>=p.deadline)return {status:'BLOCKED',reason:'搜索时间预算已用尽',expanded:count};
    const n=open.pop();
    if(n.g!==best.get(n.key)) continue;
    count++;
    const [x,y,l]=n.a;
    if(l===end[2]&&distance(n.a,end)<=grid*2+1e-8){
      // Finish on an exact off-grid pin using a short axial/diagonal pair.
      const dx=end[0]-x,dy=end[1]-y,t=Math.min(Math.abs(dx),Math.abs(dy));
      for(const mid of [[x+Math.sign(dx)*t,y+Math.sign(dy)*t,l],
                        [end[0]-Math.sign(dx)*t,end[1]-Math.sign(dy)*t,l]]){
        let last=n,ok=true;
        for(const b of [mid,end]){
          if(distance(last.a,b)<1e-9) continue;
          const d=(Math.round(Math.atan2(b[1]-last.a[1],b[0]-last.a[0])*4/Math.PI)+8)%8;
          if(turn(last.d,d)>1||!legal(last.a,b)){ok=false;break;}
          last={a:b,d,prev:last};
        }
        if(!ok) continue;
        // Compress only collinear interiors. Both endpoints at a layer transition survive.
        const points=[];
        for(let node=last;node;node=node.prev){
          const prev=node.prev;
          if(!prev||!points.length||node.d!==points.at(-1).d||node.a[2]!==prev.a[2]||node.a[2]!==points.at(-1).a[2])
            points.push(node);
        }
        const result=points.reverse().map(v=>v.a);
        result[result.length-1]=end;
        const vias=result.filter((a,i)=>i&&a[2]!==result[i-1][2]).map(a=>a.slice(0,2));
        return {status:'PREVIEW',...(p[pairedSearch]?{method:'paired-track'}:{}),net:p.net,unit:'mil',width,points:result,vias,via:vias.length?via:undefined,
          lengthMil:result.reduce((s,a,i)=>s+(i?distance(result[i-1],a):0),0),expanded:count,
          limits:'仅核输入矩形与留量。需核焊盘、换层孔、真实板框、回流、既有铜区及 DRC。'};
      }
    }
    for(const [d,[di,dj]] of dirs.entries()){
      const cost=turn(n.d,d);
      if(cost>1) continue;
      const b=[start[0]+(n.i+di)*grid,start[1]+(n.j+dj)*grid,l];
      if(legal(n.a,b)) put(n.i+di,n.j+dj,l,d,n.g+grid*Math.hypot(di,dj)+cost*bendCost+(typeof p.penalty==='function'?p.penalty(b):0),n);
    }
    if(layers.length>1&&n.spent<(p.maxVias??Infinity)&&n.prev?.a[2]===l&&jump(n))
      for(const next of layers)if(next!==l)put(n.i,n.j,next,-1,n.g+via.cost,n);
  }
  return {status:'BLOCKED',reason:count>=maxStates?'达到搜索上限':'给定网格与障碍下无路',expanded:count};
}
