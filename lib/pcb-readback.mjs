import {readLayerFacts} from './pcb-layers.mjs';
import {ratlines} from './pcb-checks.mjs';

// Local api-types.d.ts 0.3.101.420b48f4. No document changes or implicit switching.
export const readBoard = `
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
    if(type==='Component'&&typeof p.getState_Model3D==='function'){
      try{const m=p.getState_Model3D();if(m!==undefined)row.Model3D=m}catch{row.Model3D={lookupFailed:true}}
    }
    return row;
  });
}
board.rats=await (${ratlines.toString()})(eda.pcb_Document);
await (${readLayerFacts.toString()})(eda,board);
board.drc=await eda.pcb_Drc.checkDetailed({includeGroups:true});
return board;
`;

export function checkedSnapshot(cli,target,b){
  if (!b?.Pad?.length || !b.Component?.length || !Number.isInteger(b.rats?.total) ||
      !b.stack || !b.rules || !Number.isInteger(b.drc?.failedItems) ||
      !['Line','Via','Arc','Polyline','Pour','Poured'].every(k=>Array.isArray(b[k])))
    throw Error('PCB 快照缺测，检查本机 API 或目标文档');
  return {target,sessionId:cli.session.sessionId,server:cli.server,captured:new Date().toISOString(),unit:'mil',...b};
}

// Shared by the isolated editor and Node. Match every unchanged object including
// stack, pads, pours and routes, not just object counts. Missing APIs fall back.
export async function inventoryProof(board,except=[]){
  if(!globalThis.crypto?.subtle||typeof TextEncoder!=='function')return null;
  const skip=new Set(except),fields=['Component','Pad','Line','Via','Arc','Polyline','Pour','Poured','Fill','layerList'];
  const encode=x=>Array.isArray(x)?x.map(encode):x&&typeof x==='object'?
    Object.fromEntries(Object.keys(x).sort().map(k=>[k,encode(x[k])])):x;
  if(board.layerErrors?.length||fields.some(k=>k!=='Fill'&&!Array.isArray(board[k])))return null;
  const rows=fields.map(k=>(board[k]??[]).filter(v=>!(k==='Line'||k==='Via')||!skip.has(v.id))
    .map(v=>JSON.stringify(encode(v))).sort());
  const src=JSON.stringify([rows,encode(board.stack),encode(board.rules),board.copperCount]);
  const bytes=await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(src));
  return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
}
export function applyDelta(before,packet,proof){
  const d=packet.delta;
  if(!d||!proof||proof!==d.before||!Array.isArray(d.Line)||!Array.isArray(d.Via)||
    d.Line.length+d.Via.length!==packet.ids.length||!d.rats||!d.drc)
    throw Error('DELTA_MISMATCH 增量回读与原板不符，先采全量快照');
  const ids=[...d.Line,...d.Via].map(x=>x.id);
  if(new Set(ids).size!==ids.length||ids.some(id=>!packet.ids.includes(id))||
    [...before.Line,...before.Via].some(a=>ids.includes(a.id)))throw Error('DELTA_ID 增量对象身份异常');
  return {...before,Line:before.Line.concat(d.Line),Via:before.Via.concat(d.Via),rats:d.rats,drc:d.drc};
}
