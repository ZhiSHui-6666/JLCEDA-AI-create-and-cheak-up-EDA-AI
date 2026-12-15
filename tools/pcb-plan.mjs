#!/usr/bin/env node
// Local geometry only. No MCP connection, no drawing operations.
import { readFileSync } from 'node:fs';
import { decideStack } from '../lib/pcb-stack.mjs';
import { runMain } from '../lib/eda.mjs';

const finite = x=>Number.isFinite(x);
const point = p=>Array.isArray(p)&&p.length===2&&p.every(finite);
const rect = r=>Array.isArray(r)&&r.length===4&&r.every(finite)&&r[2]>r[0]&&r[3]>r[1];
const distance = (a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const expand = ([x,y,u,v],m)=>[x-m,y-m,u+m,v+m];
const inside = ([x,y],[x0,y0,x1,y1])=>x>=x0&&x<=x1&&y>=y0&&y<=y1;
const fits = (a,b)=>inside(a.slice(0,2),b)&&inside(a.slice(2),b);
const intersects = (a,b)=>a[0]<=b[2]&&a[1]<=b[3]&&b[0]<=a[2]&&b[1]<=a[3];
const common = p=>{
  if(p.unit!=='mil'||!rect(p.bounds)||!finite(p.clearance)||p.clearance<0||!Array.isArray(p.obstacles)||
    !p.obstacles.every(o=>rect(o.box)&&(o.layer===undefined||Number.isInteger(o.layer))))
    throw Error('需明确 mil、矩形 bounds、clearance 与 obstacles[].box');
};
function rotate([x,y],a){
  return ({0:[x,y],90:[-y,x],180:[-x,-y],270:[y,-x]})[a];
}

export function place(p){
  common(p);
  const {size,links,centers,layer,angles=[0,90,180,270]}=p;
  if(p.locked!==false||!Number.isInteger(layer)||!point(size)||size.some(x=>x<=0)||
     !Array.isArray(centers)||!centers.length||!centers.every(point)||!Array.isArray(angles)||!angles.length||
     !angles.every(a=>[0,90,180,270].includes(a))||!Array.isArray(links)||!links.length||
     !links.every(l=>point(l.pin)&&point(l.target)&&finite(l.weight??1)&&(l.weight??1)>0))
    throw Error('需未锁定的器件、层、外廓、候选中心、正交角和焊盘连接');
  const result=[],reject={bounds:0,collision:0};
  for(const c of centers) for(const a of angles){
    const [w,h]=rotate(size,a).map(v=>Math.abs(v)/2);
    const box=expand([c[0]-w,c[1]-h,c[0]+w,c[1]+h],p.clearance);
    if(!fits(box,p.bounds)){reject.bounds++;continue;}
    if(p.obstacles.some(o=>(o.layer===undefined||o.layer===layer||o.layer===12)&&intersects(box,o.box))){
      reject.collision++;continue;
    }
    const runs=links.map(l=>{
      const [dx,dy]=rotate(l.pin,a);
      return distance([c[0]+dx,c[1]+dy],l.target);
    });
    result.push({center:c,angle:a,score:runs.reduce((s,d,i)=>s+d*(links[i].weight??1),0),maxMil:Math.max(...runs)});
  }
  result.sort((a,b)=>a.score-b.score||a.maxMil-b.maxMil);
  return {status:result.length?'PREVIEW':'BLOCKED',reject,valid:result.length,candidates:result.slice(0,5),
    metric:'加权焊盘直线距离。仅按给定矩形和留量试排，另核对机械包络与布线通道。'};
}

// Segment vs closed rectangle, including the space between grid points.
export function crosses(a,b,box){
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

class Queue {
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
const octile=([x,y],[u,v])=>Math.max(Math.abs(x-u),Math.abs(y-v))+(Math.SQRT2-1)*Math.min(Math.abs(x-u),Math.abs(y-v));

export function route(p){
  common(p);
  const {layers,start,end,grid,width,via,bendCost=grid,maxStates=50000}=p;
  const valid=q=>Array.isArray(q)&&q.length===3&&point(q.slice(0,2))&&layers.includes(q[2]);
  if(!Array.isArray(layers)||![1,2].includes(layers.length)||new Set(layers).size!==layers.length||
     !layers.every(l=>[1,2].includes(l))||!valid(start)||!valid(end)||
     typeof p.net!=='string'||!p.net.trim()||![grid,width].every(x=>finite(x)&&x>0)||!finite(bendCost)||bendCost<0||
     !Number.isInteger(maxStates)||maxStates<1||maxStates>200000||
     (layers.length===2&&(!via||![via.cost,via.diameter,via.hole].every(v=>finite(v)&&v>0)||via.diameter<=via.hole)))
    throw Error('需网名、起终点、外层、网格、线宽及双层换孔规格与代价');
  const margin=width/2+p.clearance;
  if(layers.length===2&&(!Array.isArray(p.viaKeepouts)||!p.viaKeepouts.length||!p.viaKeepouts.every(rect)))
    return {status:'BLOCKED',reason:'双层寻路须提供 viaKeepouts，包含起终点、同网焊盘与阻焊开窗'};
  if(start[2]===end[2]&&distance(start,end)<1e-9)
    return {status:'BLOCKED',reason:'端点重合，先确认是否已经连通'};
  const bounds=expand(p.bounds,-margin);
  const walls=p.obstacles.map(o=>({...o,box:expand(o.box,margin)}));
  const legal=(a,b)=>inside(b,bounds)&&!walls.some(o=>(o.layer===undefined||o.layer===a[2]||o.layer===12)&&crosses(a,b,o.box));
  if(!legal(start,start)||!legal(end,end)) return {status:'BLOCKED',reason:'端点超界或被障碍覆盖'};
  const jump=a=>{
    const m=via.diameter/2+p.clearance;
    return inside(a,expand(p.bounds,-m))&&p.obstacles.every(o=>!inside(a,expand(o.box,m)))&&
      p.viaKeepouts.every(box=>!inside(a,expand(box,m)))&&distance(a,start)>m&&distance(a,end)>m;
  };
  const open=new Queue(), best=new Map();
  function put(i,j,l,d,g,prev){
    const key=[i,j,l,d].join(',');
    if((best.get(key)??Infinity)<=g) return;
    const a=[start[0]+grid*i,start[1]+grid*j,l];
    best.set(key,g);
    open.push({key,i,j,a,d,g,prev,f:g+octile(a,end)+(l===end[2]?0:via.cost)});
  }
  put(0,0,start[2],-1,0,null);
  let count=0;
  while(open.a.length&&count<maxStates){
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
        return {status:'PREVIEW',net:p.net,unit:'mil',width,points:result,vias,via:vias.length?via:undefined,
          lengthMil:result.reduce((s,a,i)=>s+(i?distance(result[i-1],a):0),0),expanded:count,
          limits:'仅核输入矩形与留量。需核焊盘、换层孔、真实板框、回流、既有铜区及 DRC。'};
      }
    }
    for(const [d,[di,dj]] of dirs.entries()){
      const cost=turn(n.d,d);
      if(cost>1) continue;
      const b=[start[0]+(n.i+di)*grid,start[1]+(n.j+dj)*grid,l];
      if(legal(n.a,b)) put(n.i+di,n.j+dj,l,d,n.g+grid*Math.hypot(di,dj)+cost*bendCost,n);
    }
    if(layers.length===2&&n.prev?.a[2]===l&&jump(n.a)) put(n.i,n.j,layers.find(v=>v!==l),-1,n.g+via.cost,n);
  }
  return {status:'BLOCKED',reason:count>=maxStates?'达到搜索上限':'给定网格与障碍下无路',expanded:count};
}

runMain(import.meta.url,async()=>{
  const [mode,file,...args]=process.argv.slice(2);
  const partial=args.includes('--partial');
  const pos=args.indexOf('--snapshot');
  if(args.length&&(mode!=='stack'||pos<0||!args[pos+1]||args[pos+1].startsWith('--')||
    args.length!==(partial?3:2)))throw Error('stack 仅支持 --snapshot 现场.json [--partial]');
  if(!file||!['place','route','stack'].includes(mode)) throw Error('用法 node tools/pcb-plan.mjs place|route|stack <输入.json>');
  const input=JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''));
  const board=pos<0?undefined:JSON.parse(readFileSync(args[pos+1],'utf8').replace(/^\uFEFF/,''));
  const report=mode==='stack'?decideStack(input,board,{partial,project:true}):mode==='place'?place(input):route(input);
  if(board)Object.assign(report,{target:board.target,sessionId:board.sessionId,server:board.server,captured:board.captured});
  console.log(JSON.stringify(report,null,2));
  return report.status==='BLOCKED'?1:report.status==='INCOMPLETE'?2:0;
});
