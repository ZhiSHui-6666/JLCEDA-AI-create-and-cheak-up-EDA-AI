#!/usr/bin/env node
import {routeReadiness} from '../lib/pcb-session.mjs';
import {planReview} from '../lib/copper-plan.mjs';
import {copperReview} from '../lib/pcb-copper.mjs';
import {readFileSync, writeFileSync} from '../lib/workspace.mjs';
import {parseArgs} from 'node:util';
import {runMain} from '../lib/eda.mjs';
import {decideStack} from '../lib/pcb-stack.mjs';
import {reviewQuality} from '../lib/pcb-quality.mjs';

export function qualitySummary(q){
  const counts={};
  for(const {code} of q.blockingIssues??q.issues)counts[code]=(counts[code]??0)+1;
  const longestLinks=q.modules.flatMap(m=>m.links.length?
    [{module:m.name,...m.links.reduce((a,b)=>a.gapMm>b.gapMm?a:b)}]:[]);
  return {status:q.status,counts,pendingCount:q.pending?.length,pending:q.pending?.slice(0,5),requests:q.requests,orientation:q.layout?.orientation,worstPowerLinks:q.layout?.critical.slice(0,5),viaCounts:q.viaCounts,models:q.assembly?.modelCount,
    deviceRules:q.deviceChecks?.length??0,approvalPending:q.warnings.filter(w=>w.code==='VIA_APPROVAL_PENDING').length,
    detours:q.warnings.filter(w=>w.code==='REVIEW_DETOUR').slice(0,5),
    moduleCount:q.modules.length,longestLinks:longestLinks.sort((a,b)=>b.gapMm-a.gapMm).slice(0,6),
    widestBand:q.bands?.[0],reviewCompactness:q.warnings.some(w=>['NO_MODULES','REVIEW_PIN_SPAN'].includes(w.code)),
    examples:q.issues.slice(0,6),missing:q.missing.slice(0,6),warnings:q.warnings.slice(0,6)};
}

runMain(import.meta.url,async()=>{
  const {values:v,positionals}=parseArgs({allowPositionals:true,options:{
    stack:{type:'string'},state:{type:'string'},out:{type:'string'},partial:{type:'boolean'}}});
  if(positionals.length!==1||!v.stack)throw Error('用法 node tools/pcb-quality.mjs 快照.json --stack 层数决策.json [--partial] [--state 项目.route-state.json] [--out 诊断.json]');
  const read=file=>JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''));
  const b=read(positionals[0]),decision=read(v.stack);
  const stack=decideStack(decision,b,{partial:v.partial});
  const quality=reviewQuality(b,decision,v.partial);
  const copper=v.partial?planReview(b,decision):copperReview(b,decision);
  const copperStatus=copper.issues.length?'BLOCKED':copper.missing.length?'INCOMPLETE':'OK';
  const routing=routeReadiness(v.state?read(v.state):null,b,decision,{baseline:!!v.partial,ongoing:!v.partial});
  const checks=[quality.status,stack.status,copperStatus,routing.status];
  const status=checks.includes('BLOCKED')?'BLOCKED':checks.includes('INCOMPLETE')?'INCOMPLETE':'OK';
  const header={status,independent:routing.independent,routingStatus:routing.status,routingFindings:[...routing.issues,...routing.missing].slice(0,5),copperStatus,copperFindings:[...copper.issues,...copper.missing].slice(0,6),scope:!!v.partial?'placement':'offline-quality',target:b.target,sessionId:b.sessionId,
    server:b.server,captured:b.captured,layerIssues:stack.issues,layerMissing:stack.missing,assemblyError:b.assemblyError};
  const result={...header,stack,quality,copper,routing};
  if(v.out)writeFileSync(v.out,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify(v.out?{...header,out:v.out,quality:qualitySummary(quality)}:result,null,2));
  return status==='BLOCKED'?1:status==='INCOMPLETE'?2:0;
});
