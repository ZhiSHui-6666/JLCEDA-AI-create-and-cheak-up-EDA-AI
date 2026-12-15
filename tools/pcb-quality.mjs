#!/usr/bin/env node
import {readFileSync,writeFileSync} from 'node:fs';
import {parseArgs} from 'node:util';
import {runMain} from '../lib/eda.mjs';
import {decideStack} from '../lib/pcb-stack.mjs';
import {reviewQuality} from '../lib/pcb-quality.mjs';

export function qualitySummary(q){
  const counts={};
  for(const {code} of q.issues)counts[code]=(counts[code]??0)+1;
  const longestLinks=q.modules.flatMap(m=>m.links.length?
    [{module:m.name,...m.links.reduce((a,b)=>a.gapMm>b.gapMm?a:b)}]:[]);
  return {status:q.status,counts,viaCounts:q.viaCounts,models:q.assembly?.modelCount,
    moduleCount:q.modules.length,longestLinks:longestLinks.sort((a,b)=>b.gapMm-a.gapMm).slice(0,6),
    widestBand:q.bands?.[0],reviewCompactness:q.warnings.some(w=>['NO_MODULES','REVIEW_PIN_SPAN'].includes(w.code)),
    examples:q.issues.slice(0,6),missing:q.missing.slice(0,6),warnings:q.warnings.slice(0,6)};
}

runMain(import.meta.url,async()=>{
  const {values:v,positionals}=parseArgs({allowPositionals:true,options:{
    stack:{type:'string'},out:{type:'string'},partial:{type:'boolean'}}});
  if(positionals.length!==1||!v.stack)throw Error('用法 node tools/pcb-quality.mjs 快照.json --stack 层数决策.json [--partial] [--out 诊断.json]');
  const read=file=>JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''));
  const b=read(positionals[0]),decision=read(v.stack);
  const stack=decideStack(decision,b,{partial:v.partial});
  const quality=reviewQuality(b,decision,v.partial);
  const checks=[quality.status,stack.status];
  const status=checks.includes('BLOCKED')?'BLOCKED':checks.includes('INCOMPLETE')?'INCOMPLETE':'OK';
  const header={status,scope:!!v.partial?'placement':'offline-quality',target:b.target,sessionId:b.sessionId,
    server:b.server,captured:b.captured,layerIssues:stack.issues,layerMissing:stack.missing,assemblyError:b.assemblyError};
  const result={...header,stack,quality};
  if(v.out)writeFileSync(v.out,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify(v.out?{...header,out:v.out,quality:qualitySummary(quality)}:result,null,2));
  return status==='BLOCKED'?1:status==='INCOMPLETE'?2:0;
});
