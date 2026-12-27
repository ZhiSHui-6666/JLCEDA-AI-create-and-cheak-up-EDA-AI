import {createHash} from 'node:crypto';
const text=x=>typeof x==='string'&&!!x.trim();
const id=x=>text(x)&&!['null','undefined','-','0','none','n/a'].includes(x.toLowerCase().trim())?x.trim():'';
const sku=p=>String(p?.supplierId??'').trim().toUpperCase();
const part=p=>String(p?.manufacturerId??'').trim().toUpperCase();
const key=(lib,uuid)=>JSON.stringify([lib,uuid]);
const fingerprint=p=>createHash('sha256').update(JSON.stringify([p.libraryUuid,p.uuid,p.footprintUuid,sku(p),part(p),...(p.sourceDevice?[p.sourceDevice]:[])])).digest('hex');
export const isLcsc=p=>/^C\d+$/.test(sku(p))||p?.supplierId!==null&&/^(?:LCSC|立创商城|嘉立创商城)$/i.test(String(p?.supplier??'').trim());

// lib_Device.search, lib_Device.get and older library exports use different fields.
// A footprint, a thumbnail, the 3D title and a library ID by themselves are insufficient.
export function modelBinding(p){
  const fields=[p,p?.association,p?.property].filter(Boolean);
  const ids=new Set(),libraries=new Set();
  let name;
  for(const row of fields){
    for(const value of [row.model3D?.uuid,row.model3DUuid,row.otherProperty?.['3D Model'],row.properties?.['3D Model']])
      if(id(value))ids.add(id(value));
    if(id(row.model3D?.uuid)&&id(row.model3D.libraryUuid))libraries.add(id(row.model3D.libraryUuid));
    name??=row.model3D?.name||row.model3DName||row.otherProperty?.['3D Model Title'];
  }
  if(ids.size>1||libraries.size>1)return {status:'CONFLICT'};
  if(!ids.size)return {status:'NO_BINDING'};
  const libraryUuid=[...libraries][0]||id(p.libraryUuid);
  return {status:libraryUuid?'LINKED':'UNKNOWN',uuid:[...ids][0],libraryUuid,name};
}
const probeCode=String.raw`
const args=__CLI__.args.items;
return await Promise.all(args.map(async item=>{
  try{
    if(item.op==='model'){
      const m=await eda.lib_3DModel.get(item.uuid,item.libraryUuid);
      return m?{uuid:m.uuid,libraryUuid:m.libraryUuid,name:m.name}:{unavailable:true};
    }
    const results=await eda.lib_Device.search(item.keyword||item.sku,item.libraryUuid||undefined);
    if(!Array.isArray(results))return {unavailable:true};
    if(item.op==='alternatives')return results.filter(x=>x.libraryUuid===item.libraryUuid);
    return results.filter(x=>String(x.supplierId??'').trim().toUpperCase()===item.sku);
  }catch{return {unavailable:true}}
}));
`;
async function probe(cli,queries){
  const results=[];
  for(let i=0;i<queries.length;i+=4){
    const batch=queries.slice(i,i+4);
    let rows;
    try{rows=await cli.exec(probeCode,45000,{items:batch})}
    catch(e){
      if(!/REQUEST_TIMEOUT|invoke timed out/.test(e.message))throw e;
      return [...results,...queries.slice(i).map(()=>({unavailable:true}))];
    }
    if(!Array.isArray(rows)||rows.length!==batch.length)throw Error('立创库模型回读不完整');
    results.push(...rows);
  }
  return results;
}
export async function inspectCatalog(raw,cli){
  const rows=raw.filter(p=>p?.libraryUuid&&p.uuid),checks=rows.map(modelBinding);
  const unique=new Map();
  for(const m of checks)if(m.status==='LINKED')unique.set(key(m.libraryUuid,m.uuid),{op:'model',uuid:m.uuid,libraryUuid:m.libraryUuid});
  const values=cli?await probe(cli,[...unique.values()]):[];
  const resolved=new Map([...unique.keys()].map((k,i)=>[k,values[i]]));
  return rows.map((p,i)=>{
    const m=checks[i],r=resolved.get(key(m.libraryUuid,m.uuid));
    if(m.status==='LINKED'&&cli&&!r)m.status='LOOKUP_PENDING';
    else if(m.status==='LINKED'&&r){
      m.status=r.unavailable?'LOOKUP_PENDING':
        r.uuid!==m.uuid||r.libraryUuid!==m.libraryUuid?'CONFLICT':'RESOLVED';
      if(m.status==='RESOLVED')m.name=r.name??m.name;
    }else if(m.status==='LINKED'&&p.modelCheck?.status==='RESOLVED'&&
        p.modelCheck.uuid===m.uuid&&p.modelCheck.libraryUuid===m.libraryUuid&&p.modelCheck.key===fingerprint(p))
      m.status='RESOLVED';
    return {...p,modelCheck:{...m,key:fingerprint(p),geometry:'UNTESTED'}};
  });
}
export function searchGroups(rows){
  const candidates=[],review=[];
  for(const p of rows){
    if(!isLcsc(p)||p.modelCheck?.status==='RESOLVED'&&p.modelCheck.key===fingerprint(p)
      &&id(p.footprintUuid)&&part(p)&&/^C\d+$/.test(sku(p)))candidates.push(p);
    else review.push(p);
  }
  return {candidates,review};
}
export async function lookupParts(cli,parts){
  const ids=[...new Map(Object.values(parts).filter(isLcsc).filter(p=>/^C\d+$/.test(sku(p)))
    .map(p=>[key(p.libraryUuid,sku(p)),{op:'device',sku:sku(p),libraryUuid:p.libraryUuid}])).values()];
  const raw=await probe(cli,ids);
  return inspectCatalog(raw.flatMap(x=>Array.isArray(x)?x:[]),cli);
}
function next(status){
  if(status==='NO_BINDING')return '换查同规格且有绑定的候选，指定料保留并补真实模型';
  if(status==='CONFLICT')return '核对库、完整型号、料号、封装与模型身份';
  if(status==='RESOLVED')return '首次导入核对模型绑定，实排导出 OBJ 复验';
  return '用 pcb-preflight --library 精确回查料号，继续独立选型';
}
export function screenParts(parts,catalog=[],{refresh=false}={}){
  const rows=[],checked={};
  for(const [ref,p] of Object.entries(parts)){
    checked[ref]=p;
    if(!isLcsc(p))continue;
    const exact=catalog.filter(c=>sku(c)===sku(p)&&part(c)===part(p)&&part(p)&&c.libraryUuid===p.libraryUuid);
    const found=[...new Map(exact.map(c=>[JSON.stringify([c.uuid,c.footprintUuid,c.modelCheck?.libraryUuid,c.modelCheck?.uuid,c.modelCheck?.status]),c])).values()];
    const c=found.length===1?found[0]:null;
    const saved=p.modelEvidence,fp=fingerprint(p);
    let evidence=!refresh&&saved?.key===fp?saved:null;
    if(saved&&!evidence){
      const {modelEvidence,...record}=p;
      checked[ref]=record;
    }
    if(c){
      const current=modelBinding(c);
      const m=c.modelCheck?.key===fingerprint(c)&&current.uuid===c.modelCheck.uuid&&
        current.libraryUuid===c.modelCheck.libraryUuid&&current.status==='LINKED'?c.modelCheck:current;
      const same=p.uuid===c.uuid,footMatch=p.footprintUuid===c.footprintUuid;
      // Project library UUIDs can be remapped on import. Preserve the provenance of both versions.
      const mapped=!same&&p.sourceDevice?.uuid===c.uuid&&p.sourceDevice?.footprintUuid===c.footprintUuid&&
        p.sourceDevice?.libraryUuid===c.libraryUuid&&text(p.sourceDevice?.evidence);
      const local=/^[a-f0-9]{16}$/i,publicId=/^[a-f0-9]{32}$/i;
      const possibleRemap=local.test(p.uuid)&&publicId.test(c.uuid)&&
        (footMatch||local.test(p.footprintUuid)&&publicId.test(c.footprintUuid));
      let status=m.status;
      if(!id(c.footprintUuid)||!id(p.footprintUuid)||!id(p.uuid)||same&&!footMatch||
        !same&&!mapped&&(p.sourceDevice||!possibleRemap))status='CONFLICT';
      else if(!same&&!mapped&&status==='RESOLVED')status='CHECK_SOURCE';
      evidence={key:fp,status,keyword:c.modelKeyword??(saved?.key===fp?saved.keyword:undefined),uuid:m.uuid,libraryUuid:m.libraryUuid,name:m.name,
        source:{uuid:c.uuid,libraryUuid:c.libraryUuid,footprintUuid:c.footprintUuid},geometry:'UNTESTED'};
    }else if(found.length>1||catalog.some(r=>sku(r)===sku(p)&&r.libraryUuid===p.libraryUuid))evidence={key:fp,status:'CONFLICT'};
    const bound=modelBinding(p);
    let status=evidence?.status??(bound.status==='NO_BINDING'?'UNKNOWN':bound.status);
    if(bound.status==='CONFLICT'||evidence?.uuid&&bound.uuid&&
        (bound.uuid!==evidence.uuid||bound.libraryUuid!==evidence.libraryUuid))status='CONFLICT';
    if(['RESOLVED','CHECK_SOURCE'].includes(status)&&(!id(evidence.uuid)||!id(evidence.libraryUuid)||!id(evidence.source?.uuid)||
        !id(evidence.source?.footprintUuid)||evidence.source.libraryUuid!==p.libraryUuid))status='UNKNOWN';
    const exception=p.fixedPart===true||p.locked===true||p.sourceReadOnly===true||['specified','unique','no-body'].includes(p.modelPolicy?.mode)&&text(p.modelPolicy.source)&&text(p.modelPolicy.reason);
    const state=status==='RESOLVED'?'CHECK_EXPORT':status==='CHECK_SOURCE'?'VERIFY_IMPORT':exception&&status!=='CONFLICT'?'KEEP_PENDING':
      status==='NO_BINDING'?'RESELECT':status==='CONFLICT'?'VERIFY_IDENTITY':'RECHECK';
    const row={ref,ask:false,supplierId:p.supplierId,manufacturerId:p.manufacturerId,status,state,
      next:state==='VERIFY_IMPORT'?'项目库重映射，按料号及完整型号匹配，首件回读并核对封装与模型。':state==='KEEP_PENDING'?'保留原料，补模型或无实体依据，实际装配继续待核':next(status)};
    rows.push(row);
    if(evidence)checked[ref]={...p,modelEvidence:{...evidence,status}};
  }
  const review=rows.filter(r=>['RESELECT','VERIFY_IDENTITY','RECHECK'].includes(r.state)),pending=rows.filter(r=>r.state==='KEEP_PENDING');
  const remapped=rows.filter(r=>r.state==='VERIFY_IMPORT');
  return {review,pending,remapped,checked,rows,summary:{total:rows.length,resolved:rows.length-review.length-pending.length-remapped.length,remapped:remapped.length,
    reselect:review.filter(r=>r.state==='RESELECT').length,recheck:review.filter(r=>r.state==='RECHECK').length,conflict:review.filter(r=>r.state==='VERIFY_IDENTITY').length,keep:pending.length,geometry:'UNTESTED'}};
}
export function placedModels(components,parts={}){
  const pending=[];
  for(const c of components){
    if(!Object.hasOwn(c,'Model3D'))continue;
    const ref=c.Designator,expected=parts[ref]?.modelEvidence,actual=c.Model3D;
    if(actual?.lookupFailed)pending.push({ref,status:'PLACED_LOOKUP_PENDING',next:'检查读回能力并复核实排装配导出'});
    else if(!id(actual?.uuid))pending.push({ref,status:'PLACED_NO_MODEL',next:'保留网表回执，核实当前封装的模型绑定，勿重发导入'});
    else if(expected?.uuid&&(expected.libraryUuid!==actual.libraryUuid||expected.uuid!==actual.uuid))
      pending.push({ref,status:'PLACED_MODEL_CHANGED',next:'核对当前型号与原始模型，重导装配快照'});
  }
  return pending;
}

// Select the next read-only sample to verify. Neither a catalog match nor this
// queue authorizes a substitution or changes a schematic/BOM.
export async function modelRecovery(screen,catalog=[],cli){
  const jobs=screen.review.filter(r=>r.status==='NO_BINDING');
  const keywordSet=(p)=>[...new Set([part(p),p.modelSearch,p.modelEvidence?.keyword]
    .filter(q=>text(q)&&!/^C\d+$/i.test(q.trim())).map(q=>q.trim().toUpperCase()))];
  const queries=new Map();
  if(cli)for(const {ref} of jobs){
    const p=screen.checked[ref];
    for(const keyword of keywordSet(p).slice(0,2))
      queries.set(key(p.libraryUuid,keyword),{op:'alternatives',keyword,libraryUuid:p.libraryUuid});
  }
  const rows=await probe(cli,[...queries.values()]);
  const bySearch=new Map([...queries.keys()].map((k,i)=>[k,rows[i]]));
  const raw=rows.flatMap(xs=>Array.isArray(xs)?xs:[]);
  const checked=cli?await inspectCatalog(raw,cli):[];
  const pool=searchGroups([...catalog,...checked]).candidates.filter(isLcsc);
  const queue=[];
  for(const item of [...screen.review,...screen.pending]){
    const {ref,status}=item,p=screen.checked[ref],keys=keywordSet(p);
    const job={ref,ask:false,continueIndependent:true,write:false};
    if(item.state==='KEEP_PENDING'||status!=='NO_BINDING'){
      queue.push({...job,action:item.state==='KEEP_PENDING'?'KEEP_AND_VERIFY':
        status==='CONFLICT'?'VERIFY_IDENTITY':'LOOKUP_PENDING',next:item.next});
      continue;
    }
    const tried=new Set([sku(p)]);
    for(const h of Array.isArray(p.modelHistory)?p.modelHistory:[])
      if(text(h?.reason))tried.add(sku(h));
    const returned=keys.map(q=>bySearch.get(key(p.libraryUuid,q))).filter(Boolean);
    const options=new Map();
    for(const c of pool){
      if(c.libraryUuid!==p.libraryUuid||tried.has(sku(c)))continue;
      if(p.manufacturer&&c.manufacturer&&p.manufacturer!==c.manufacturer)continue;
      const identical=part(c)===part(p);
      const sameQuery=keys.includes(String(c.modelKeyword??'').trim().toUpperCase())||
        returned.some(xs=>Array.isArray(xs)&&xs.some(x=>x.uuid===c.uuid&&sku(x)===sku(c)));
      if(!identical&&!sameQuery)continue;
      const candidate={supplierId:sku(c),manufacturerId:c.manufacturerId,uuid:c.uuid,libraryUuid:c.libraryUuid,
        footprintUuid:c.footprintUuid,model:c.modelCheck.uuid,samePart:identical,
        sameFootprint:p.footprintUuid===c.footprintUuid};
      options.set(key(c.uuid,sku(c)),candidate);
    }
    const ordered=[...options.values()].sort((a,b)=>Number(b.samePart)-Number(a.samePart)||
      Number(b.sameFootprint)-Number(a.sameFootprint)||a.supplierId.localeCompare(b.supplierId));
    const retry=returned.some(x=>!Array.isArray(x))||[...catalog,...checked].some(c=>c.libraryUuid===p.libraryUuid&&
      !tried.has(sku(c))&&['LINKED','LOOKUP_PENDING'].includes(c.modelCheck?.status));
    queue.push({...job,action:ordered.length?'VERIFY_SAMPLE':retry?'LOOKUP_PENDING':'REPAIR_BINDING',
      excluded:[...tried],count:ordered.length,sample:ordered[0],alternates:ordered.slice(1,4),
      next:ordered.length?'自主查规格、封装孔、逐脚映射与机械条件。首件复验失败记录原因，换下一候选。':
      retry?'保留缺测，换用同轮搜索记录复核，继续独立项。':
      '本次未找到可复验候选。按实际规格换关键词查库或补原件模型，保留已完成部分。'});
  }
  return queue;
}
