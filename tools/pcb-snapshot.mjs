#!/usr/bin/env node
import {readFileSync, writeFileSync, outputPath} from '../lib/workspace.mjs';
import { parseArgs } from 'node:util';
import { decideStack } from '../lib/pcb-stack.mjs';
import { connect, runMain } from '../lib/eda.mjs';
import {readBoard,checkedSnapshot} from '../lib/pcb-readback.mjs';
import { inspectLayers } from '../lib/pcb-layers.mjs';
import { drcReport } from '../lib/pcb-checks.mjs';
import { collectEvidence } from '../lib/pcb-evidence.mjs';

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
  const {values,positionals:[path]}=parseArgs({allowPositionals:true,options:{stack:{type:'string'},assembly:{type:'boolean'}}});
  if(!path?.endsWith('.json')) throw Error('用法 node tools/pcb-snapshot.mjs <新的本地快照.json> [--assembly] [--stack 层数决策.json]');
  outputPath(path);
  const decision=values.stack?JSON.parse(readFileSync(values.stack,'utf8').replace(/^\uFEFF/,'')):undefined;
  const b=await snapshot(await connect(),{assembly:values.assembly});
  writeFileSync(path,JSON.stringify(b)+'\n',{flag:'wx'});
  const layers=decision?decideStack(decision,b,{partial:true}):inspectLayers(b,{}, {partial:true});
  console.log(JSON.stringify({path,target:b.target,session:b.sessionId,server:b.server,components:b.Component.length,
    assembly:!!b.assembly,assemblyError:b.assemblyError,exportErrors:b.assembly?.data.errors,
    layerStatus:layers.status,layerCounts:layers.counts,layerIssues:layers.issues,layerMissing:layers.missing,
    pads:b.Pad.length,tracks:b.Line.length,ratlines:b.rats.total,partialList:b.rats.hasMore,drc:drcReport(b.drc,undefined,b)}));
  return layers.issues.length?1:drcReport(b.drc,undefined,b).missing.length||layers.missing.length||b.assemblyError||b.assembly?.data.errors?.length?2:0;
});
