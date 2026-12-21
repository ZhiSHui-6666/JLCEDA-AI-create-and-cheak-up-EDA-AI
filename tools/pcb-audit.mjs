#!/usr/bin/env node
import {readFileSync} from '../lib/workspace.mjs';
import { parseArgs } from 'node:util';
import { runMain } from '../lib/eda.mjs';
import { inspectLayers,validFill } from '../lib/pcb-layers.mjs';
import { decideStack } from '../lib/pcb-stack.mjs';
import { reviewQuality } from '../lib/pcb-quality.mjs';
import { qualitySummary } from './pcb-quality.mjs';
import { drcSummary } from '../lib/pcb-checks.mjs';

const round=x=>Math.round(x*1e4)/1e4;
const pair=(x,y)=>[round(x),round(y)].join(',');
const onLine=(l,x,y)=>{
  const dx=l.EndX-l.StartX,dy=l.EndY-l.StartY;
  return Math.abs(dx*(y-l.StartY)-dy*(x-l.StartX))<1e-5 &&
    (x-l.StartX)*(x-l.EndX)+(y-l.StartY)*(y-l.EndY)<=1e-6;
};

export function audit(b, {net, limit=8}={}) {
  for(const type of ['Line','Via','Pad','Pour','Poured','Arc'])
    if(!Array.isArray(b[type])) throw Error('缺测 '+type);
  if(!b.Pad.length) throw Error('焊盘缺测');
  const filter = p=>!net || p.Net===net;
  const lines=b.Line.filter(filter), vias=b.Via.filter(filter), pads=b.Pad.filter(filter);
  const pours=b.Pour.filter(filter);
  if(net && ![...lines,...vias,...pads,...pours,...b.Arc.filter(filter)].length) throw Error('未找到目标网络');
  const groups=new Map(), issues={duplicate:[],overlap:[],cycle:[],viaReview:[],unfilled:[],zeroLength:[]};
  const collect=(name,id)=>issues[name].push(id);
  let length=0;
  for(const l of lines){
    if(![l.StartX,l.StartY,l.EndX,l.EndY,l.Layer,l.LineWidth].every(Number.isFinite)) throw Error('走线几何缺测 '+l.id);
    const d=Math.hypot(l.EndX-l.StartX,l.EndY-l.StartY);
    if(!d) {collect('zeroLength',l.id);continue;}
    length+=d;
    if(!groups.has(l.Net)) groups.set(l.Net,[]);
    groups.get(l.Net).push(l);
  }
  // A cycle here is a review candidate in the endpoint graph, never an instruction to delete.
  for(const [name,group] of groups){
    const parents=new Map(), seen=new Map(), slopes=new Map();
    function find(n){
      let p=n;
      while(parents.has(p)) p=parents.get(p);
      if(n!==p) parents.set(n,p);
      return p;
    }
    const holes=new Set(vias.filter(v=>v.Net===name).map(v=>pair(v.X,v.Y)));
    for(const l of group){
      const {Layer:L,StartX:x,StartY:y,EndX:u,EndY:v,id}=l;
      const [a,z]=[pair(x,y),pair(u,v)].sort(), key=L+':'+a+':'+z;
      if(seen.has(key)) {collect('duplicate',[name,L,seen.get(key),id]);continue;}
      seen.set(key,id);
      const node=s=>find(holes.has(s)?'via:'+s:L+':'+s);
      const start=node(a),end=node(z);
      if(start===end) collect('cycle',[name,L,id]);
      else parents.set(start,end);
      const m=u===x?null:(v-y)/(u-x);
      const dir=L+'|'+(m===null?'v'+round(x):round(m)+'|'+round(y-m*x));
      const [lo,hi]=(m===null?[y,v]:[x,u]).sort((a,b)=>a-b);
      if(!slopes.has(dir)) slopes.set(dir,[]);
      slopes.get(dir).push({lo,hi,id});
    }
    for(const spans of slopes.values()){
      let last;
      for(const s of spans.sort((a,b)=>a.lo-b.lo)){
        if(last && last.hi>s.lo+1e-4) collect('overlap',[name,last.id,s.id]);
        if(!last||last.hi<s.hi) last=s;
      }
    }
  }
  for(const v of vias){
    if(![v.X,v.Y].every(Number.isFinite)) throw Error('过孔坐标缺测');
    const layers=new Set((groups.get(v.Net)??[]).filter(l=>onLine(l,v.X,v.Y)).map(l=>l.Layer));
    if(layers.size<2) collect('viaReview',[v.Net,v.id,[...layers]]);
  }
  const pourSummary=pours.map(p=>{
    const fills=b.Poured.filter(f=>f.PourPrimitiveId===p.id&&f.Layer===p.Layer);
    const count=fills.reduce((s,f)=>s+(Array.isArray(f.PourFills)?f.PourFills.filter(validFill).length:0),0);
    if(!count) collect('unfilled',[p.Net,p.id,p.Layer]);
    return {net:p.Net,layer:p.Layer,id:p.id,fillRecords:count,keepIslands:p.PreserveSilos};
  });
  const rats=b.rats, drc=b.drc;
  let details;
  try{details=drcSummary(drc);}catch{details=null;}
  const measured=Number.isInteger(rats?.total)&&rats.total>=0&&rats.hasMore===false&&
    rats.items?.length===rats.total&&details!==null;
  return {target:b.target??null,scope:net??'all',verdict:measured?'REVIEW':'incomplete',
    counts:{pads:pads.length,lines:lines.length,arcs:b.Arc.filter(filter).length,vias:vias.length,
      straightMil:round(length),pours:pours.length},
    board:{ratlines:rats?.total??null,partialList:rats?.hasMore,drc:details},
    issues:Object.fromEntries(Object.entries(issues).map(([k,v])=>[k,{count:v.length,examples:v.slice(0,limit)}])),
    pours:pourSummary.slice(0,limit),
    limits:'仅查直线重合与端点回路。跨层按同坐标过孔近似，单层接线孔可能接铜。填充记录不证明连通。禁止按此报告直接删线或判定通过。'};
}

runMain(import.meta.url,async()=>{
  const {values,positionals:[file]}=parseArgs({allowPositionals:true,options:{net:{type:'string'},stack:{type:'string'}}});
  if(!file) throw Error('用法 node tools/pcb-audit.mjs <快照.json> [--net GND] [--stack 层数决策.json]');
  const board=JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''));
  const report=audit(board,values);
  const opts={partial:true,project:!values.net};
  const decision=values.stack?JSON.parse(readFileSync(values.stack,'utf8').replace(/^\uFEFF/,'')):undefined;
  const layers=decision?decideStack(decision,board,opts):inspectLayers(board,{},opts);
  const quality=reviewQuality(board,decision,true);
  report.boardQuality=qualitySummary(quality);
  report.layers=layers;
  if(layers.issues.length||quality.issues.length)report.verdict='BLOCKED';
  else if(layers.missing.length||quality.missing.length)report.verdict='incomplete';
  console.log(JSON.stringify(report,null,2));
  return report.verdict==='BLOCKED'?1:report.verdict==='incomplete'?2:0;
});
