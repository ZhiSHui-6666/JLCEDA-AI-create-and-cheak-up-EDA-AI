#!/usr/bin/env node
// One read-only check before freezing parts. No EDA connection and no board writes.
import {readFileSync} from '../lib/workspace.mjs';
import {parseArgs} from 'node:util';
import {runMain} from '../lib/eda.mjs';
import {sample} from '../examples/pcb-assembly.mjs';
import {reviewQuality} from '../lib/pcb-quality.mjs';

const read=path=>JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,''));
const text=v=>typeof v==='string'&&v.trim().length>0;
export function checkParts(parts){
  const missing=[],groups=new Map();
  if(!parts||Array.isArray(parts)||!Object.keys(parts).length)throw Error('需按位号提供选型记录');
  for(const [ref,p] of Object.entries(parts)){
    if(!text(ref)||!p||!['uuid','libraryUuid','footprintUuid'].every(k=>text(p[k]))||
       !(p.supplierId===null&&text(p.reason))&&(!text(p.manufacturerId)||!text(p.supplierId))){
      missing.push('选型记录不完整 '+ref);continue;
    }
    const key=JSON.stringify([p.libraryUuid,p.footprintUuid]);
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(ref);
  }
  const samples=[...groups.values()].map(refs=>({sample:refs[0],count:refs.length}));
  return {missing,samples};
}

runMain(import.meta.url,async()=>{
  const {values:v}=parseArgs({options:{parts:{type:'string'},snapshot:{type:'string'}}});
  const parts=v.parts?read(v.parts):null;
  const {missing,samples}=v.parts?checkParts(parts):{missing:[],samples:[]};
  let python='INCOMPLETE',models=null;
  try{
    const trial=reviewQuality(sample());
    if(trial.status==='OK'&&trial.assembly?.modelCount===2)python='OK';
    else missing.push('装配工具自检失败 '+trial.missing[0]);
  }catch(e){missing.push('检查 Python 版本和子进程权限 '+e.message.slice(0,160))}
  if(v.snapshot){
    const b=read(v.snapshot);
    const refs=new Set();
    for(const c of b.Component){
      refs.add(c.Designator);
      const expected=parts?.[c.Designator],custom=expected?.supplierId===null&&text(expected.reason);
      if(!c.Footprint?.uuid||!custom&&!text(c.ManufacturerId)||parts&&(
        expected?.footprintUuid!==c.Footprint?.uuid||(!custom||expected?.manufacturerId)&&expected?.manufacturerId!==c.ManufacturerId))
        missing.push('核实模型对应型号和封装 '+c.Designator);
    }
    if(parts)for(const ref of Object.keys(parts))if(!refs.has(ref))missing.push('快照缺件 '+ref);
    if(python==='OK'){
      const q=reviewQuality(b,{},true);
      models=q.assembly?.modelCount??0;
      if(!models||models!==refs.size)missing.push('模型数量或配准异常');
      missing.push(...(q.assembly?.missing??q.missing));
    }
  }
  const status=missing.length?'INCOMPLETE':'READY';
  console.log(JSON.stringify({status,python,models,footprints:samples.length,samples:samples.slice(0,12),
    missingCount:missing.length,missing:missing.slice(0,8),
    scope:'仅核运行环境、选型字段及可选快照的模型配准。未提供现场快照时仍须核实实物封装和三维模型。不能代替布局门禁。'}));
  return missing.length?2:0;
});
