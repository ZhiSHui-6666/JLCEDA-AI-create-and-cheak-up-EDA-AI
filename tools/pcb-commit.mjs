#!/usr/bin/env node
import {byteChecks} from '../lib/pcb-joint.mjs';
import {routingReview} from '../lib/pcb-routing-plan.mjs';
import {signalLayers,withLedger} from '../lib/pcb-strategy.mjs';
import {planReview} from '../lib/copper-plan.mjs';
// One reviewed branch. Never delete, import or submit a board-wide route.
import {readFileSync, writeFileSync, outputPath} from '../lib/workspace.mjs';
import {existsSync} from 'node:fs';
import {parseArgs} from 'node:util';
import {runMain,connect} from '../lib/eda.mjs';
import {copperCode} from '../lib/controlled.mjs';
import {compilePreview,recordVerifiedSave,routeEvidence,routingKey} from '../lib/pcb-session.mjs';
import {drcReport} from '../lib/pcb-checks.mjs';
import {checkedSnapshot,inventoryProof,applyDelta} from '../lib/pcb-readback.mjs';
import {snapshot} from './pcb-snapshot.mjs';
import {snapshotGeometry,assessPcb} from './pcb-gate.mjs';

const read=p=>JSON.parse(readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const close=(v,n)=>Math.abs(v-n)<.005;
export function verifyBatch(before,after,s,items,ids,net){
  const keep={...after,Line:after.Line.filter(x=>!ids.includes(x.id)),Via:after.Via.filter(x=>!ids.includes(x.id))};
  if(routingKey(before,s)!==routingKey(keep,s)||ids.length!==items.length||new Set(ids).size!==ids.length)
    throw Error('范围外变更或写入数量异常，暂停并回读');
  for(const [i,p] of items.entries()){
    const via=p.kind==='via',v=after[via?'Via':'Line'].find(x=>x.id===ids[i]);
    if(v?.Net!==net||(via?!close(v.X,p.x)||!close(v.Y,p.y)||!close(v.Diameter,p.diameter)||!close(v.HoleDiameter,p.hole):
      v.Layer!==p.layer||!close(v.LineWidth,p.width)||!close(v.StartX,p.x)||!close(v.StartY,p.y)||!close(v.EndX,p.u)||!close(v.EndY,p.v)))
      throw Error('写入回读不一致 '+ids[i]);
  }
}
export async function precheck(b,s,state,p){
  if(state.failure)throw Error('RECOVER 先用失败后的新快照运行 survey，核对实际差异');
  const items=compilePreview(state,b,s,p);
  const candidate={...b,Line:[...b.Line],Via:[...b.Via]};
  for(const [i,a] of items.entries()){
    const obj={id:'preview-'+i,Net:p.net};
    if(a.kind==='via')candidate.Via.push({...obj,X:a.x,Y:a.y,Diameter:a.diameter,HoleDiameter:a.hole});
    else candidate.Line.push({...obj,StartX:a.x,StartY:a.y,EndX:a.u,EndY:a.v,Layer:a.layer,LineWidth:a.width});
  }
  const drc=drcReport(b.drc,undefined,b),g=await snapshotGeometry(candidate);
  const checks=assessPcb(drc,g,{partial:true,widths:s.widths??{}});
  const copper=planReview(candidate,s);
  const routing=routingReview(candidate,s,signalLayers(b,s),{checkEscape:false});
  const bytes=byteChecks(candidate,s,p.net);
  const missing=[...bytes.missing,...routing.missing,...copper.missing,...drc.missing,routeEvidence(state,b,s,p)].filter(Boolean);
  const issues=[...bytes.issues,...routing.issues,...copper.issues,...checks.blockers];
  return {status:issues.length?'BLOCKED':missing.length?'INCOMPLETE':'PRECHECK-ONLY',net:p.net,items,issues,missing};
}
export async function applyBranch(cli,b,s,p,items){
  const target=b.target,ids=[],start=performance.now(),fast=cli.inlineReadback===true;
  const timing={mode:fast?'combined':'separate',batches:0,batchMs:0,editorWriteMs:0,editorReadMs:0};
  let current=await snapshot(cli,{expected:target});
  timing.baselineMs=Math.round(performance.now()-start);
  if(b.sessionId!==current.sessionId||routingKey(b,s)!==routingKey(current,s))throw Error('会话或现场与候选不符');
  const checkDrc=b=>{
    const drc=drcReport(b.drc,undefined,b);
    if(drc.missing.length||drc.clearance||drc.other)throw Error('局部 DRC 异常，停止追加，回读并局部修复');
  };
  checkDrc(current);
  for(let i=0;i<items.length;){
    const group=items.slice(i,i+(i===0?1:5)),t=performance.now();
    // The scoped bridge checks session, project, board and document at both
    // ends of a combined call. The controlled write also checks its target.
    if(!fast)await cli.requireDocument('pcb',target);
    const before=fast?await inventoryProof(current).catch(()=>null):null;
    const raw=await cli.exec(copperCode,fast?120000:60000,{...target,items:group,net:p.net,readback:fast,before});
    const added=fast?raw?.ids:raw;
    if(!Array.isArray(added)||group.length!==added.length)throw Error('写入数量缺测，禁止重复提交');
    const next=fast?checkedSnapshot(cli,target,raw?.delta?applyDelta(current,raw,before):raw.board):await snapshot(cli,{expected:target});
    if(raw?.delta)timing.deltaBatches=(timing.deltaBatches??0)+1;
    if(fast)timing.payloadBytes=(timing.payloadBytes??0)+Buffer.byteLength(JSON.stringify(raw));
    timing.batches++;
    timing.batchMs+=Math.round(performance.now()-t);
    if(fast){timing.editorWriteMs+=raw.writeMs;timing.editorReadMs+=raw.readMs}
    verifyBatch(current,next,s,group,added,p.net);
    checkDrc(next);
    current=next;ids.push(...added);i+=group.length;
  }
  const save=performance.now();
  await cli.requireDocument('pcb',target);
  if(await cli.exec('return await eda.pcb_Document.save();',120000)!==true)throw Error('保存未确认，禁止重复写入');
  timing.saveMs=Math.round(performance.now()-save);
  const saved=performance.now(),after=await snapshot(cli,{expected:target});
  verifyBatch(b,after,s,items,ids,p.net);
  checkDrc(after);
  timing.afterMs=Math.round(performance.now()-saved);
  timing.totalMs=Math.round(performance.now()-start);
  return {after,ids,timing};
}
runMain(import.meta.url,async()=>{
  const {values:v,positionals:[file]}=parseArgs({allowPositionals:true,options:{
    stack:{type:'string'},input:{type:'string'},state:{type:'string'},apply:{type:'boolean'},out:{type:'string'}}});
  if(!file||!v.stack||!v.input||!v.state||v.apply&&(!v.out||existsSync(outputPath(v.out))))
    throw Error('pcb-commit.mjs 快照 --stack 决策 --state 账本 --input 单分支候选 [--apply --out 新快照]');
  const b=read(file),s=read(v.stack),state=read(v.state),p=read(v.input);
  const started=performance.now();
  const check=await precheck(b,s,state,p);
  if(check.status!=='PRECHECK-ONLY'||!v.apply){
    console.log(JSON.stringify(check,null,2));return check.issues.length?1:check.missing.length?2:0;
  }
  outputPath(v.state);
  const precheckMs=Math.round(performance.now()-started),cli=await connect();
  const receipt=JSON.stringify(p.receipt);
  withLedger(v.state,(_,ledger)=>{
    if(ledger.failure)throw Error('RECOVER 已有待核实提交');
    compilePreview(ledger,b,s,p);
    ledger.failure={net:p.net,receipt,at:Date.now(),pending:true};
  });
  let result;
  try{
    result=await applyBranch(cli,b,s,p,check.items);
    writeFileSync(v.out,JSON.stringify(result.after),{flag:'wx'});
    withLedger(v.state,(_,ledger)=>{
      if(ledger.failure?.receipt!==receipt)throw Error('账本占用已变化，核对最新回读');
      recordVerifiedSave(ledger,b,s,p,result.after);
      delete ledger.failure;
      (ledger.commits??=[]).push({net:p.net,precheckMs,...result.timing,ratlines:result.after.rats.total});
    });
  }catch(e){
    withLedger(v.state,(_,ledger)=>{
      ledger.failure={net:p.net,receipt,at:Date.now(),message:e.message};
      (ledger.commits??=[]).push({net:p.net,failed:true,precheckMs,attemptMs:Math.round(performance.now()-started)});
    });
    throw Error(e.message+'；先回读现场并核查局部差异，不重发写入');
  }
  const {after,ids,timing}=result;
  console.log(JSON.stringify({status:'SAVED-RECHECK',net:p.net,ids,out:v.out,ratlines:after.rats.total,precheckMs,timing}));
  return 0;
});
