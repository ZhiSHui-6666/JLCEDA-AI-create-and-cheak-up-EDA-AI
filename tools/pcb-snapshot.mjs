#!/usr/bin/env node
import { readFileSync,writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { decideStack } from '../lib/pcb-stack.mjs';
import { connect, runMain } from '../lib/eda.mjs';
import { readLayerFacts, inspectLayers } from '../lib/pcb-layers.mjs';
import { ratlines } from '../lib/pcb-checks.mjs';
import { collectEvidence } from '../lib/pcb-evidence.mjs';

// Local api-types.d.ts 0.3.101.420b48f4. No document changes or implicit switching.
const readBoard = `
const board = {};
const fields = {
  Component:'Designator Name X Y Layer Rotation PrimitiveLock Pads Footprint ManufacturerId',
  Pad:'PadNumber X Y Layer Rotation Pad Net Hole Metallization',
  Line:'StartX StartY EndX EndY Net Layer LineWidth PrimitiveLock',
  Via:'X Y Diameter HoleDiameter ViaType Net PrimitiveLock',
  Arc:'StartX StartY EndX EndY Net Layer LineWidth ArcAngle PrimitiveLock',
  Polyline:'Layer Polygon LineWidth',
  Pour:'Net Layer ComplexPolygon PreserveSilos PrimitiveLock'
};
for (const [type,keys] of Object.entries(fields)) {
  const items = await eda['pcb_Primitive'+type].getAll();
  if (!Array.isArray(items)) throw Error('缺测 '+type);
  board[type] = items.map(p=>{
    const row={id:p.getState_PrimitiveId()};
    for(const k of keys.split(' ')) row[k]=p['getState_'+k]();
    return row;
  });
}
board.rats=await (${ratlines.toString()})(eda.pcb_Document);
await (${readLayerFacts.toString()})(eda,board);
board.drc=await eda.pcb_Drc.checkDetailed({includeGroups:true});
return board;
`;

export async function snapshot(cli,{assembly=false,expected}={}) {
  const target = await cli.requireDocument('pcb',expected);
  const b = await cli.exec(readBoard);
  await cli.requireDocument('pcb',target);
  if (!b?.Pad?.length || !b.Component?.length || !Number.isInteger(b.rats?.total) ||
      !b.stack || !b.rules || !Number.isInteger(b.drc?.failedItems) ||
      !['Line','Via','Arc','Polyline','Pour','Poured'].every(k=>Array.isArray(b[k])))
    throw Error('PCB 快照缺测，检查本机 API 或目标文档');
  const board={target,sessionId:cli.session.sessionId,server:cli.server,captured:new Date().toISOString(),unit:'mil',...b};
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
  const decision=values.stack?JSON.parse(readFileSync(values.stack,'utf8').replace(/^\uFEFF/,'')):undefined;
  const b=await snapshot(await connect(),{assembly:values.assembly});
  writeFileSync(path,JSON.stringify(b)+'\n',{flag:'wx'});
  const layers=decision?decideStack(decision,b,{partial:true}):inspectLayers(b,{}, {partial:true});
  console.log(JSON.stringify({path,target:b.target,session:b.sessionId,server:b.server,components:b.Component.length,
    assembly:!!b.assembly,assemblyError:b.assemblyError,exportErrors:b.assembly?.data.errors,
    layerStatus:layers.status,layerCounts:layers.counts,layerIssues:layers.issues,layerMissing:layers.missing,
    pads:b.Pad.length,tracks:b.Line.length,ratlines:b.rats.total,partialList:b.rats.hasMore,drc:b.drc.failedItems}));
  return layers.issues.length?1:layers.missing.length||b.assemblyError||b.assembly?.data.errors?.length?2:0;
});
