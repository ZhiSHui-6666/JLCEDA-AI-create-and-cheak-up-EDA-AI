#!/usr/bin/env node
// Local geometry only. No MCP connection, no drawing operations.
import {readFileSync} from '../lib/workspace.mjs';
import { decideStack } from '../lib/pcb-stack.mjs';
import { planeFilter } from '../lib/pcb-plane.mjs';
import {planReview,boxOk} from '../lib/copper-plan.mjs';
import { runMain } from '../lib/eda.mjs';
 
import {prepare,octile,common,route} from '../lib/router-search.mjs';
export {route,crosses,verifiedLayers,entryShift} from '../lib/router-search.mjs';
const finite = x=>Number.isFinite(x);
const point = p=>Array.isArray(p)&&p.length===2&&p.every(finite);
const rect = r=>Array.isArray(r)&&r.length===4&&r.every(finite)&&r[2]>r[0]&&r[3]>r[1];
const distance = (a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const expand = ([x,y,u,v],m)=>[x-m,y-m,u+m,v+m];
const inside = ([x,y],[x0,y0,x1,y1])=>x>=x0&&x<=x1&&y>=y0&&y<=y1;
const fits = (a,b)=>inside(a.slice(0,2),b)&&inside(a.slice(2),b);
const intersects = (a,b)=>a[0]<=b[2]&&a[1]<=b[3]&&b[0]<=a[2]&&b[1]<=a[3];
function rotate([x,y],a){
  return ({0:[x,y],90:[-y,x],180:[-x,-y],270:[y,-x]})[a];
}

export function placeWithCopper(p,b,s){
  const review=planReview(b,s,'plan');
  if(review.status!=='OK')return {...review,candidates:[]};
  // A source or load may sit on its own corridor. Other footprints stay out.
  const part=p.ref&&b.Component?.find(c=>c.Designator===p.ref);
  const pads=new Set((part?.Pads??[]).map(pin=>part.id+pin.primitiveId));
  const reserved=s.copperPlan.filter(r=>r.layer===p.layer&&boxOk(r.exclusiveMil)&&
    !r.anchors?.some(id=>pads.has(id))).map(r=>({box:r.exclusiveMil,layer:r.layer,net:r.net}));
  return {...place({...p,obstacles:[...p.obstacles,...reserved]}),copper:'OK',reserved:reserved.length};
}

export function place(p){
  common(p);
  const {size,links,centers,layer,angles=[0,90,180,270]}=p;
  if(p.locked!==false||!Number.isInteger(layer)||!point(size)||size.some(x=>x<=0)||
     !Array.isArray(centers)||!centers.length||!centers.every(point)||!Array.isArray(angles)||!angles.length||
     !angles.every(a=>[0,90,180,270].includes(a))||!Array.isArray(links)||!links.length||
     !links.every(l=>point(l.pin)&&point(l.target)&&finite(l.weight??1)&&(l.weight??1)>0))
    throw Error('需未锁定的器件、层、外廓、候选中心、正交角和焊盘连接');
  for(const l of links)if(l.maxMil!==undefined&&(!(finite(l.maxMil)&&l.maxMil>0)||!l.evidence?.trim()))
    throw Error('脚距上限需要正数 maxMil 和 evidence');
  const result=[],reject={bounds:0,collision:0,span:0};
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
    if(runs.some((d,i)=>d>links[i].maxMil)){reject.span++;continue}
    result.push({center:c,angle:a,score:runs.reduce((s,d,i)=>s+d*(links[i].weight??1),0),maxMil:Math.max(...runs)});
  }
  result.sort((a,b)=>a.score-b.score||a.maxMil-b.maxMil);
  return {status:result.length?'PREVIEW':'BLOCKED',reject,valid:result.length,candidates:result.slice(0,5),
    bestByAngle:angles.map(angle=>result.find(c=>c.angle===angle)??{angle,status:'BLOCKED'}),
    metric:'加权焊盘直线距离。仅按给定矩形和留量试排，另核对机械包络与布线通道。'};
}

// One start, one net, one immutable obstacle set. No board edits or other branches.
export function batch(p,board){
  if(!Array.isArray(p.ends)||!p.ends.length||p.ends.length>64||'end' in p||'nets' in p||'requests' in p||
    (p.maxVias!==undefined&&(!Number.isSafeInteger(p.maxVias)||p.maxVias<0)))
    throw Error('batch 只接受一个分支及 1 至 64 个 ends，maxVias 需为非负整数');
  if(Boolean(p.plane)!==Boolean(board))throw Error('plane 与 --snapshot 必须成对提供');
  const filter=p.plane?planeFilter(board,p.net,p.plane):null;
  const seen=new Set(),tried=new Set(),rejected=new Map(),eligible=[],found=[];
  const reject=key=>rejected.set(key,(rejected.get(key)??0)+1);
  for(const end of p.ends){
    const key=JSON.stringify(end);
    if(seen.has(key)){reject('重复端点');continue}
    seen.add(key);
    const ready=prepare({...p,end});
    if(ready.status){reject(ready.reason);continue}
    if(filter&&!filter(end)){reject('未命中指定主铜区的同网通孔');continue}
    eligible.push(end);
  }
  eligible.sort((a,b)=>Number(a[2]!==p.start[2])-Number(b[2]!==p.start[2])||
    octile(p.start,a)-octile(p.start,b));
  let expanded=0,attempts=0,streak=0,last='',stop='候选已检查';
  const budget=p.maxStates??50000;
  // Search on the original layer first, then consider layer changes only
  // for the same branch. Failed trials share one state budget.
  const passes=p.layers.length>1?[[p.start[2]],...(p.maxVias===0?[]:[p.layers])]:[p.layers];
  outer:for(const layers of passes){
    const ceiling=passes.length===2&&layers.length===1?Math.ceil(budget/3):budget;
    for(const end of eligible){
      if(!layers.includes(end[2]))continue;
      if(expanded>=budget){stop='总搜索预算已用尽';break outer}
      if(expanded>=ceiling)break;
      tried.add(end);
      const trial=route({...p,layers,end,maxStates:ceiling-expanded});
      attempts++;expanded+=trial.expanded??0;
      if(trial.status==='PREVIEW'&&trial.vias.length<=(p.maxVias??Infinity)){
        found.push(trial);last='';streak=0;
        if(found.length===3){stop='已取得三个候选';break outer}
      }else{
        const reason=trial.reason??'超出换层预算';
        reject(reason);
        streak=reason===last?streak+1:1;last=reason;
        if(expanded>=budget){stop='总搜索预算已用尽';break outer}
        if(streak>=3){stop='连续三次同因失败，复查通道或局部重排';break outer}
      }
    }
    if(found.length){
      if(tried.size<eligible.length)stop=expanded>=ceiling?'原层搜索预算已用尽，保留已找到的候选':'已找到同层候选，未试跨层';
      break;
    }
  }
  if(!attempts)stop='没有可试算端点，核对禁区、铜区或图层';
  found.sort((a,b)=>a.vias.length-b.vias.length||a.lengthMil-b.lengthMil||a.points.length-b.points.length);
  return {status:found.length?'PREVIEW':'BLOCKED',net:p.net,eligible:eligible.length,untried:eligible.length-tried.size,attempts,expanded,
    rejected:Object.fromEntries(rejected),stop,candidates:found,
    limits:'只比较已试算的同一分支。铜区同轮廓筛选不能证明实际回流或连通，写前复核目标与禁孔区。'};
}

runMain(import.meta.url,async()=>{
  const [mode,file,...args]=process.argv.slice(2);
  const partial=args.includes('--partial');
  const pos=args.indexOf('--snapshot');
  if(mode==='place'&&args.length){
    const k=args.indexOf('--stack');
    if(pos<0||k<0||args.length!==4||!args[pos+1]||!args[k+1])
      throw Error('正式试排用 place 输入.json --snapshot 导入.json --stack 叠层.json');
    const read=f=>JSON.parse(readFileSync(f,'utf8').replace(/^\uFEFF/,''));
    const result=placeWithCopper(read(file),read(args[pos+1]),read(args[k+1]));
    console.log(JSON.stringify(result,null,2));
    return result.status==='BLOCKED'?1:result.status==='INCOMPLETE'?2:0;
  }
  if(args.length&&(!['stack','batch'].includes(mode)||mode==='batch'&&partial||pos<0||!args[pos+1]||args[pos+1].startsWith('--')||
    args.length!==(partial?3:2)))throw Error('stack 仅支持 --snapshot 现场.json [--partial]');
  if(!file||!['place','route','stack','batch'].includes(mode)) throw Error('用法 node tools/pcb-plan.mjs place|route|batch|stack <输入.json>');
  const input=JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''));
  const board=pos<0?undefined:JSON.parse(readFileSync(args[pos+1],'utf8').replace(/^\uFEFF/,''));
  const report=mode==='stack'?decideStack(input,board,{partial,project:true}):mode==='place'?place(input):
    mode==='batch'?batch(input,board):route(input);
  if(board)Object.assign(report,{target:board.target,sessionId:board.sessionId,server:board.server,captured:board.captured});
  console.log(JSON.stringify(report,null,2));
  return report.status==='BLOCKED'?1:report.status==='INCOMPLETE'?2:0;
});
