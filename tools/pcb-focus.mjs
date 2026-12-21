#!/usr/bin/env node
import {readFileSync} from '../lib/workspace.mjs';
import { parseArgs } from 'node:util';
import { runMain } from '../lib/eda.mjs';

export function focus(b,{ref,net,limit=8,offset=0}){
  if(!b.Component?.length||!b.Pad?.length||!Array.isArray(b.Line)||!Array.isArray(b.Via))
    throw Error('需要 PCB 快照');
  if((!net&&!ref)||!Number.isInteger(limit)||limit<1||limit>50||!Number.isInteger(offset)||offset<0)
    throw Error('需要 --net 或 --ref，limit 1..50，offset 非负整数');
  const refs=new Map();
  for(const c of b.Component) for(const p of c.Pads??[]){
    refs.set(c.id+p.primitiveId,c.Designator);
  }
  const matches=b.Component.filter(c=>c.Designator===ref);
  if(ref&&matches.length!==1) throw Error('位号未匹配或重复');
  const origin=ref?matches[0]:null;
  const selected=b.Pad.filter(p=>(!net||p.Net===net)&&(!origin||refs.get(p.id)===ref));
  if(!selected.length) throw Error('未读到匹配焊盘，请核位号、网名和封装映射');
  const x=origin?.X??selected[0].X,y=origin?.Y??selected[0].Y;
  const signals=new Set(selected.map(p=>p.Net).filter(Boolean));
  const relatives=b.Component.filter(c=>c!==origin).map(c=>({
    ref:c.Designator,dx:c.X-x,dy:c.Y-y,layer:c.Layer,angle:c.Rotation,locked:c.PrimitiveLock,
    shared:[...new Set((c.Pads??[]).map(p=>p.net).filter(n=>signals.has(n)))].slice(0,6)
  })).sort((a,b)=>Math.hypot(a.dx,a.dy)-Math.hypot(b.dx,b.dy));
  const rats=b.rats?.items?.filter(r=>signals.has(r.net));
  const page=rows=>rows.slice(offset,offset+limit);
  return {target:b.target,unit:'mil',ref,net,origin:[x,y],offset,
    counts:{pads:selected.length,lines:b.Line.filter(p=>signals.has(p.Net)).length,
      vias:b.Via.filter(p=>signals.has(p.Net)).length,ratlines:b.rats?.hasMore===false&&b.rats.items?.length===b.rats.total?rats.length:null},
    pads:page(selected).map(p=>({id:p.id,ref:refs.get(p.id)??null,pin:p.PadNumber,net:p.Net,
      x:p.X,y:p.Y,layer:p.Layer,rotation:p.Rotation,shape:p.Pad?.[0]})),
    nearby:page(relatives),rats:page(rats??[]),notice:'坐标为实际读回值，邻件偏移相对 origin。分页结果仅供定位，不包含全部障碍。'};
}

runMain(import.meta.url,async()=>{
  const {values,positionals:[file]}=parseArgs({allowPositionals:true,options:{
    ref:{type:'string'},net:{type:'string'},limit:{type:'string'},offset:{type:'string'}}});
  if(!file) throw Error('用法 <快照.json> --net <网名> 或 --ref <位号>');
  const b=JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''));
  console.log(JSON.stringify(focus(b,{...values,limit:Number(values.limit??8),offset:Number(values.offset??0)}),null,2));
  return 0;
});
