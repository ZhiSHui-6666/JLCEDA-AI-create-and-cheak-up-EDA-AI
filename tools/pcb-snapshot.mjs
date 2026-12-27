#!/usr/bin/env node
import {stageAction} from '../lib/task.mjs';
import {workspace,prepareOutput,readFileSync, writeFileSync, outputPath} from '../lib/workspace.mjs';
import {placementChecks} from '../lib/autonomy.mjs';
import {parseArgs} from 'node:util';
import { decideStack } from '../lib/pcb-stack.mjs';
import { connect, runMain } from '../lib/eda.mjs';
import {readBoard,checkedSnapshot} from '../lib/pcb-readback.mjs';
import { inspectLayers } from '../lib/pcb-layers.mjs';
import { drcReport } from '../lib/pcb-checks.mjs';
import { collectEvidence } from '../lib/pcb-evidence.mjs';

// Pre-import observation only. Never treats an empty PCB as a usable routing snapshot.
async function inventoryOf(eda){
  const counts={},missing=[];
  for(const key of ['Component','Pad','Line','Via','Arc','Polyline','Fill','Pour','Poured','String']){
    try{
      const a=await eda['pcb_Primitive'+key].getAll();
      if(!Array.isArray(a))throw Error('not a list');
      counts[key]=a.length;
    }catch{missing.push(key)}
  }
  return {counts,missing};
}
export async function inventory(cli){
  const target=await cli.requireDocument('pcb');
  const r=await cli.exec('return await ('+inventoryOf.toString()+')(eda);');
  await cli.requireDocument('pcb',target);
  if(!r?.counts||!Array.isArray(r.missing))throw Error('板面清点缺测，核对会话与文档');
  const observed=Object.values(r.counts);
  const valid=observed.length===10&&observed.every(x=>Number.isSafeInteger(x)&&x>=0);
  return {target,sessionId:cli.session.sessionId,...r,status:!valid||r.missing.length?'INCOMPLETE':
    observed.some(x=>x>0)?'HAS_OBJECTS':'NO_LISTED_OBJECTS',
    scope:'仅观察列出的图元，不授权覆盖，不代替导入后逐脚比对与完整快照'};
}

export async function snapshot(cli,{assembly=false,expected}={}) {
  const target = await cli.requireDocument('pcb',expected);
  const b = await cli.exec(readBoard);
  await cli.requireDocument('pcb',target);
  const board=checkedSnapshot(cli,target,b);
  if(assembly){
    try{board.assembly=await collectEvidence(cli,board,()=>snapshot(cli,{expected:target}))}
    catch(e){board.assemblyError=e.message}
    await cli.requireDocument('pcb',target);
  }
  return board;
}

runMain(import.meta.url, async()=>{
  const {values,positionals:[path]}=parseArgs({allowPositionals:true,options:{inventory:{type:'boolean'},state:{type:'string'},stack:{type:'string'},assembly:{type:'boolean'}}});
  if(values.inventory){
    if(path||values.assembly||values.stack||values.state)throw Error('清点单独使用 pcb-snapshot.mjs --inventory');
    const r=await inventory(await connect());
    console.log(JSON.stringify(r));
    return r.status==='INCOMPLETE'?2:0;
  }
  if(!path?.endsWith('.json')) throw Error('用法 node tools/pcb-snapshot.mjs <新的本地快照.json> [--assembly] [--stack 层数决策.json]');
  prepareOutput(path,{exclusive:true});
  const decision=values.stack?JSON.parse(readFileSync(values.stack,'utf8').replace(/^\uFEFF/,'')):undefined;
  const cli=await connect();
  const b=await snapshot(cli,{assembly:values.assembly});
  writeFileSync(path,JSON.stringify(b)+'\n',{flag:'wx'});
  const layers=decision?decideStack(decision,b,{partial:true}):inspectLayers(b,{}, {partial:true});
  let gate;
  if(decision&&b.rats.total===0){
    const {finishBoard}=await import('./pcb-gate.mjs');
    gate=await finishBoard(cli,decision,values.state?()=>JSON.parse(readFileSync(values.state,'utf8').replace(/^\uFEFF/,'')):undefined,b.target);
  }else if(decision&&values.assembly)gate=placementChecks(b,decision);
  const followUp=gate?.stage==='placement'&&gate.status==='OK'&&decision.routingPlan?
    {action:'VERIFY_ROUTABILITY',ask:false,next:'检查同版 solve、ready 和门禁，再复核布局。已有同版结果直接复用。'}:
    gate?.stage==='placement'?stageAction('placement',gate,workspace.status()):gate?.followUp;
  console.log(JSON.stringify({path,gate,followUp,target:b.target,session:b.sessionId,server:b.server,components:b.Component.length,
    assembly:!!b.assembly,assemblyError:b.assemblyError,exportErrors:b.assembly?.data.errors,
    layerStatus:layers.status,layerCounts:layers.counts,layerIssues:layers.issues,layerMissing:layers.missing,
    pads:b.Pad.length,tracks:b.Line.length,ratlines:b.rats.total,partialList:b.rats.hasMore,drc:drcReport(b.drc,undefined,b)}));
  if(gate&&gate.status!=='OK')return gate.status==='BLOCKED'?1:2;
  return layers.issues.length?1:drcReport(b.drc,undefined,b).missing.length||layers.missing.length||b.assemblyError||b.assembly?.data.errors?.length?2:0;
});
