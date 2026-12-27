#!/usr/bin/env node
// Offline by default. --library performs read-only queries for exact supplier IDs.
import {inspectCatalog,lookupParts,screenParts,placedModels,modelRecovery} from '../lib/part-model.mjs';
import {connect} from '../lib/eda.mjs';
import {writeFileSync,workspace} from '../lib/workspace.mjs';
import {readFileSync} from '../lib/workspace.mjs';
import {componentAction} from '../lib/autonomy.mjs';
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
    const key=JSON.stringify([p.libraryUuid,p.uuid,p.footprintUuid,p.supplierId,p.manufacturerId,p.modelEvidence?.uuid]);
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(ref);
  }
  const samples=[...groups.values()].map(refs=>({sample:refs[0],count:refs.length}));
  return {missing,samples};
}

runMain(import.meta.url,async()=>{
  const {values:v}=parseArgs({options:{library:{type:'boolean'},catalog:{type:'string',multiple:true},out:{type:'string'},equivalence:{type:'string'},parts:{type:'string'},snapshot:{type:'string'}}});
  const repair=v.equivalence?componentAction(read(v.equivalence)):undefined;
  const parts=v.parts?read(v.parts):null;
  if(v.parts)checkParts(parts);
  if((v.catalog||v.library||v.out)&&!parts||v.catalog&&v.library)throw Error('用 --parts 搭配 --library 或 --catalog');
  let catalog=[],cli,t;
  if(v.catalog)catalog=await inspectCatalog(v.catalog.flatMap(f=>{
    const c=read(f);return [...(c.candidates??[]),...(c.review??[])].map(p=>({...p,modelKeyword:c.keyword??p.modelKeyword}));
  }));
  if(v.library){
    cli=await connect();t=workspace.status()?.target;
    if(!t)throw Error('先绑定当前工程');
    await cli.requireDocument(t.kind,t);
    catalog=await lookupParts(cli,parts);
    await cli.requireDocument(t.kind,t);
  }
  const model=screenParts(parts??{},catalog,{refresh:!!(v.catalog||v.library)});
  const recovery=await modelRecovery(model,catalog,cli);
  if(cli)await cli.requireDocument(t.kind,t);
  const {missing,samples}=parts?checkParts(model.checked):{missing:[],samples:[]};
  let python='INCOMPLETE',models=null,placed=[],diagnostics=[];
  try{
    const trial=reviewQuality(sample());
    if(trial.status==='OK'&&trial.assembly?.modelCount===2)python='OK';
    else missing.push('装配工具自检失败 '+trial.missing[0]);
  }catch(e){missing.push('检查 Python 版本和子进程权限 '+e.message.slice(0,160))}
  if(v.snapshot){
    const b=read(v.snapshot);
    placed=placedModels(b.Component,model.checked);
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
      diagnostics=q.assembly?.modelDiagnostics??[];
      if(!models||models!==refs.size)missing.push('模型数量或配准异常');
      missing.push(...(q.assembly?.missing??q.missing));
    }
  }
  for(const d of [...placed,...diagnostics]){
    if(!d.ref||recovery.some(r=>r.ref===d.ref))continue;
    recovery.push({ref:d.ref,ask:false,continueIndependent:true,write:false,action:'VERIFY_ASSEMBLY',next:d.next});
  }
  const status=missing.length||placed.length?'INCOMPLETE':
    model.review.some(r=>r.state!=='RECHECK')?'MODEL_REVIEW':model.review.length?'MODEL_PENDING':
    model.pending.length?'KEEP_PENDING':model.remapped.length?'VERIFY_IMPORT':'READY';
  if(v.out)writeFileSync(v.out,JSON.stringify(model.checked,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({status,repair,python,models,out:v.out,
    ask:false,recovery,modelSummary:model.summary,review:model.review,pending:model.pending,verifyImport:model.remapped.map(r=>r.ref),placed,diagnostics,
    continueIndependent:true,footprints:samples.length,samples:samples.slice(0,12),
    missingCount:missing.length,missing:missing.slice(0,8),
    scope:'只读预检。模型元数据可查不代表导出完整，按实际装配快照复验。按 recovery 自主复核，保留指定料和独立组。'}));
  return ['INCOMPLETE','MODEL_REVIEW'].includes(status)?2:0;
});
