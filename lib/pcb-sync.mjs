import {lookupParts,placedModels,screenParts,modelRecovery} from './part-model.mjs';
import {createHash} from 'node:crypto';
import {existsSync,readFileSync} from 'node:fs';
import {isDeepStrictEqual as equal} from 'node:util';
import {journal,validId} from './project-flow.mjs';
import {projectProfile,systemReview} from './design-audit.mjs';
import {guardStage} from './task.mjs';

// Serialized in the editor. The second inventory is taken inside the import invocation.
async function observe(eda){
  const types={
    Component:'Designator Footprint Pads X Y Rotation Layer PrimitiveLock ManufacturerId',
    Pad:'PadNumber Net X Y Layer',
    Line:'StartX StartY EndX EndY Layer LineWidth Net PrimitiveLock',
    Via:'X Y Diameter HoleDiameter Net PrimitiveLock',
    Arc:'StartX StartY EndX EndY Layer Net LineWidth ArcAngle PrimitiveLock',
    Polyline:'Polygon Layer LineWidth',Fill:'Net Layer',Pour:'Net Layer ComplexPolygon',
    Poured:'Net Layer PourPrimitiveId PourFills',String:'X Y Layer'
  };
  const result={};
  for(const [type,fields] of Object.entries(types)){
    const objects=await eda['pcb_Primitive'+type].getAll();
    if(!Array.isArray(objects))throw Error('SYNC_INCOMPLETE 清点缺测 '+type);
    const rows=objects.map(o=>{
      const row={id:o.getState_PrimitiveId()};
      if(!row.id)throw Error('SYNC_INCOMPLETE 缺少图元 ID '+type);
      for(const key of fields.split(' ')){
        const fn=o['getState_'+key];
        if(typeof fn==='function')row[key]=fn.call(o);
      }
      if(type==='Poured'){
        row.Net??=result.Pour.find(p=>p.id===row.PourPrimitiveId)?.Net;
        if(Array.isArray(row.PourFills))row.PourFills=row.PourFills.map(f=>f&&({
          id:f.id,fill:f.fill,lineWidth:f.lineWidth,path:f.path?.getSource?.()??f.path
        }));
      }
      if(type==='Component'){
        if(typeof o.getState_Model3D==='function'){
          try{const m=o.getState_Model3D();if(m!==undefined)row.Model3D=m}catch{row.Model3D={lookupFailed:true}}
        }
        row.Footprint=row.Footprint?.uuid??null;
        row.Pads=row.Pads?.map(p=>p.primitiveId).sort();
      }
      return row;
    }).sort((a,b)=>a.id.localeCompare(b.id));
    if(new Set(rows.map(o=>o.id)).size!==rows.length)throw Error('清点 ID 重复 '+type);
    result[type]=rows;
  }
  return JSON.stringify(result);
}
export const observeCode='return await ('+observe.toString()+')(eda);';
async function importBoard(eda,a,read){
  const current=await read(eda);
  if(current!==a.before)return {sent:false,reason:'BOARD_CHANGED'};
  if(a.force&&Object.values(JSON.parse(current)).some(rows=>rows.length))
    throw Error('禁止强制导入已有内容的 PCB');
  const d=await eda.dmt_SelectControl.getCurrentDocumentInfo(),p=await eda.dmt_Project.getCurrentProjectInfo();
  const boards=await eda.dmt_Board.getAllBoardsInfo();
  const matches=boards.filter(b=>b.name===a.board||b.schematic?.uuid===a.schematicId||b.pcb?.uuid===a.documentId);
  const b=matches[0];
  if(d?.uuid!==a.documentId||(p?.uuid||p?.projectUuid)!==a.projectId||matches.length!==1||
     b.name!==a.board||b.schematic?.uuid!==a.schematicId||b.pcb?.uuid!==a.documentId||
     [b,b.pcb,b.schematic].some(o=>o.parentProjectUuid&&o.parentProjectUuid!==a.projectId))
    throw Error('SCOPE-BLOCKED 同步前工程或关联已改变');
  const accepted=a.force?await eda.pcb_Document.importChanges(a.schematicId,true):
    await eda.pcb_Document.importChanges(a.schematicId);
  return {sent:true,accepted:accepted===true};
}
export const importCode='return await ('+importBoard.toString()+')(eda,__CLI__.args,('+observe.toString()+'));';
const permits=new WeakMap();
export function checkSync(input,scope){
  const permit=permits.get(input.args);
  permits.delete(input.args);
  if(!permit||!equal(permit.scope,scope)||!equal(permit.args,input.args))throw Error('SCOPE-BLOCKED 使用 pcb-sync 核对导入范围');
  guardStage(scope,'placement');
}
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const copper=['Line','Via','Arc','Pour','Poured','Fill'];
const protectedRows=b=>[...copper,'Polyline'].map(k=>b[k]);
const footprint=c=>[c.id,c.Designator,c.Footprint,c.X,c.Y,c.Rotation,c.Layer,c.PrimitiveLock,c.ManufacturerId,c.Pads];
function retained(b){
  return {fixed:hash(protectedRows(b)),parts:b.Component.map(c=>[c.id,hash(footprint(c))])};
}
function moved(prior,current,plan){
  if(plan?.embedded?.length&&prior.parts.length===0){
    const native=new Set(plan.embedded.map(e=>e.id));
    current={...current,Via:current.Via.filter(v=>!native.has(v.id))};
  }
  const now=retained(current),ids=new Map(now.parts);
  return now.fixed!==prior.fixed||prior.parts.some(([id,proof])=>proof!==ids.get(id));
}
function sourceRefs(pins){
  const refs=new Set();
  for(const [pin,net] of Object.entries(pins??{})){
    if(!/^[^.]+\.[^.]+$/.test(pin)||net!==null&&(typeof net!=='string'||!net.trim()))
      throw Error('SYNC_INCOMPLETE 逐脚网表格式异常');
    refs.add(pin.split('.')[0]);
  }
  if(!refs.size)throw Error('SYNC_INCOMPLETE 原理图无可核对的引脚');
  return refs;
}
export function compareBoard(pins,b,parts){
  const refs=sourceRefs(pins),seen=new Set(),missing=[],blocked=[],changes=[],added=[];
  const embedded=[],viaIds=new Map(b.Via.map(v=>[v.id,v])),claimed=new Set();
  if(viaIds.size!==b.Via.length)blocked.push('过孔 ID 重复');
  const byId=new Map(b.Pad.map(p=>[p.id,p])),owners=new Set(),found=new Set();
  const nets=new Set(copper.flatMap(k=>b[k].map(p=>p.Net)).filter(Boolean));
  const unclassified=copper.some(k=>b[k].some(p=>p.Net===undefined));
  const blank=Object.values(b).every(rows=>rows.length===0);
  for(const c of b.Component){
    const ref=c.Designator;
    if(!ref||seen.has(ref)){blocked.push('位号缺测或重复 '+ref);continue}
    seen.add(ref);
    if(!refs.has(ref)){blocked.push('删除或未映射器件 '+ref);continue}
    if(!c.Footprint||!Array.isArray(c.Pads)||!c.Pads.length||
       ![c.X,c.Y,c.Rotation,c.Layer].every(Number.isFinite)||typeof c.PrimitiveLock!=='boolean')
      missing.push('器件、坐标、锁定或封装缺测 '+ref);
    const part=parts?.[ref];
    if(part?.footprintUuid&&part.footprintUuid!==c.Footprint||part?.manufacturerId&&part.manufacturerId!==c.ManufacturerId)
      blocked.push('封装或型号变更 '+ref);
    for(const raw of c.Pads??[]){
      const id=c.id+raw;
      const p=byId.get(id)??byId.get(raw);
      if(typeof raw==='string'&&raw&&viaIds.has(id)){
        if(p||claimed.has(id)){blocked.push('封装孔归属冲突 '+ref);continue}
        claimed.add(id);embedded.push({ref,id});continue;
      }
      if(!p||owners.has(p.id)||p.Net===undefined||p.PadNumber==null){missing.push('焊盘映射缺测 '+ref);continue}
      owners.add(p.id);
      const pin=ref+'.'+p.PadNumber;
      if(!Object.hasOwn(pins,pin)){
        if(p.Net)blocked.push('网表外有网络焊盘 '+pin);
        continue;
      }
      found.add(pin);
      const old=p.Net||null,next=pins[pin];
      if(old===next)continue;
      changes.push({pin,old,next});
      if(c.PrimitiveLock||unclassified||nets.has(old)||nets.has(next))blocked.push('锁定、既有铜或未知网络 '+pin);
    }
  }
  for(const ref of refs){
    if(!seen.has(ref))added.push(ref);
    if(parts&&!parts[ref]?.footprintUuid)missing.push('缺少选型封装 '+ref);
  }
  if(parts)for(const ref of Object.keys(parts))if(!refs.has(ref))blocked.push('选型与源网表不一致 '+ref);
  for(const pin of Object.keys(pins))if(seen.has(pin.split('.')[0])&&!found.has(pin))missing.push('缺焊盘 '+pin);
  if(b.Pad.some(p=>!owners.has(p.id)))blocked.push('存在未归属焊盘');
  const status=blocked.length?'PROTECTED':missing.length?'INCOMPLETE':!added.length&&!changes.length?'MATCH':
    blank?'INITIAL':'INCREMENTAL';
  return {status,added,changes,blocked,missing,embedded,pins:Object.keys(pins).length,refs:refs.size,
    partsVerified:!!parts&&status==='MATCH',blank};
}
function createdHere(store,scope){
  const t=scope.target;
  function read(name){
    const path=store.check('Projects/'+scope.name+'/'+name);
    if(existsSync(path))return JSON.parse(readFileSync(path,'utf8'));
  }
  const r=read('pcb-created-'+t.documentId+'.json'),s=read('project-create.json');
  const same=o=>o?.pcbId===t.documentId&&o.projectId===t.projectId&&o.board===t.board&&o.schematicId===t.schematicId;
  return same(r)&&r.session===t.sessionId||same(s)&&s.done&&s.request.session===t.sessionId;
}
export function reconcileInitial(prior,source,plan,b){
  if(!prior?.pending||prior.source!==source||prior.plan?.status!=='INITIAL'||!prior.plan.blank||
    prior.result?.sent!==true||prior.result.accepted!==true||prior.same!==true||prior.preserved!==true||
    prior.keep.parts.length||prior.keep.fixed!==hash(protectedRows(Object.fromEntries([...copper,'Polyline'].map(k=>[k,[]]))))||
    plan.status!=='MATCH'||!plan.partsVerified||b.Polyline.some(p=>p.Layer!==11))return false;
  const ids=new Set(plan.embedded.map(e=>e.id));
  return copper.every(k=>b[k].every(o=>k==='Via'&&ids.has(o.id)));
}
export async function syncBoard(cli,store,readPins,options={}){
  const scope=store.status(),t=scope?.target,d=scope?.drawing;
  if(t?.kind!=='pcb'||!d||d.pcbId!==t.documentId||d.schematicId!==t.schematicId||d.board!==t.board||
     t.sessionId!==cli.session.sessionId||d.projectId!==t.projectId)throw Error('先 from-schematic 核对图册，再 use-pcb 进入对应板');
  guardStage(scope,'placement');
  const page=options.page??d.sourcePage;
  if(options.ackCancel&&options.apply)throw Error('核对取消时不能同时导入');
  if(!validId(page))throw Error('缺少来源页 UUID，传 --page 同图册页UUID');
  const path='Projects/'+scope.name+'/pcb-sync-'+t.projectId+'-'+t.documentId+'.json';
  const inspect=async()=>{
    await cli.requireDocument('pcb',t);
    const raw=await cli.exec(observeCode,90000);
    if(!equal(scope,store.status()))throw Error('SCOPE-BLOCKED 同步期间绑定变化');
    return {raw,b:JSON.parse(raw)};
  };
  return journal(store,path,async(prior,save)=>{
    await cli.requireDocument('pcb',t);
    const pins=await readPins(cli,scope,page);
    const source=hash(Object.entries(pins??{}).sort(([a],[b])=>a.localeCompare(b)));
    const {raw,b}=await inspect();
    const plan=compareBoard(pins,b,options.parts);
    const key=[t.projectId,t.board,t.schematicId,t.documentId];
    const system=systemReview(pins,projectProfile(store),options.parts);
    const placed=placedModels(b.Component,options.parts);
    const summary={key,page,source,plan,system,placed,receipt:path,pending:options.parts?[]:['未提供选型表，型号和封装待核']};
    if(prior&&!equal(prior.key,key))throw Error('SCOPE-BLOCKED 同步回执归属改变');
    if(prior?.pending){
      if(options.ackCancel&&prior.result?.accepted===false&&prior.source===source&&prior.before===hash(raw)){
        save({...prior,pending:false,cancelled:true});
        return {...summary,status:'CANCELLED',imported:false};
      }
      if(reconcileInitial(prior,source,plan,b)){
        const again=await readPins(cli,scope,page);
        const final=await inspect();
        if(equal(again,pins)&&final.raw===raw){
          const delta={outline:b.Polyline.map(p=>p.id),embedded:plan.embedded,after:hash(raw)};
          save({...prior,pending:false,recovered:true,delta});
          return {...summary,status:'RECOVERED',delta,imported:false};
        }
        return {...summary,status:'RECOVER',next:'二次清点有变化，保留回执并只读核对'};
      }
      if(prior.source!==source||plan.status!=='MATCH'||moved(prior.keep,b))
        return {...summary,status:'RECOVER',next:'上次导入结果未确认。核对同板差异及客户端回执，禁止重发'};
      save({...prior,pending:false,recovered:true});
      return {...summary,status:'RECOVERED',imported:false};
    }
    if(options.ackCancel)throw Error('没有可核对的取消回执');
    if(plan.status==='MATCH')return {...summary,status:'MATCH',imported:false};
    if(options.apply&&system.issues.length)return {...summary,status:'SYSTEM_INCOMPLETE',imported:false,next:'先修复关键端点，继续独立分析'};
    if(!options.apply||!['INITIAL','INCREMENTAL'].includes(plan.status))
      return {...summary,status:plan.status,imported:false};
    if(plan.status==='INCREMENTAL'&&!options.parts)
      return {...summary,status:'NEED_PARTS',next:'复用本轮选型记录 --parts，先排除封装和型号改变'};
    // Only new BOM rows can require re-selection. Never re-import a board to repair a model.
    const added=Object.fromEntries(plan.added.filter(ref=>options.parts?.[ref]).map(ref=>[ref,options.parts[ref]]));
    let screening=screenParts(added);
    const unresolved=screening.review.filter(r=>['UNKNOWN','LINKED','LOOKUP_PENDING'].includes(r.status));
    if(unresolved.length){
      const query=Object.fromEntries(unresolved.map(({ref})=>[ref,added[ref]]));
      const verified=await lookupParts(cli,query);
      screening=screenParts(added,verified);
      if(!equal(store.status(),scope))throw Error('SCOPE-BLOCKED 模型回查期间绑定变化');
      await cli.requireDocument('pcb',t);
    }
    // A temporary read failure leaves assembly pending. It does not establish a missing binding.
    const deferred=screening.review.filter(r=>['UNKNOWN','LINKED','LOOKUP_PENDING'].includes(r.status));
    const review=screening.review.filter(r=>!deferred.includes(r));
    if(review.length){
      const recovery=await modelRecovery(screening,[],cli);
      await cli.requireDocument('pcb',t);
      return {...summary,status:'MODEL_REVIEW',imported:false,ask:false,recovery,
        review,modelPending:[...screening.pending,...deferred],continueIndependent:true,
        next:'按 recovery 自行核验候选或修复绑定。只处理对应位号，保留指定料并继续独立项。'};
    }
    const force=Boolean(options.forceSupported&&!prior&&plan.blank&&createdHere(store,scope));
    const args={projectId:t.projectId,documentId:t.documentId,board:t.board,schematicId:t.schematicId,before:raw,force};
    const log={key,source,page,force,pending:true,before:hash(raw),keep:retained(b),plan,time:new Date().toISOString()};
    save(log);
    permits.set(args,{args:structuredClone(args),scope});
    const result=await cli.exec(importCode,150000,args);
    if(result?.sent===false){
      save({...log,pending:false,sent:false});
      return {...summary,status:'REFRESH',imported:false};
    }
    const after=await inspect();
    const post=compareBoard(pins,after.b,options.parts);
    const preserved=!moved(log.keep,after.b,post);
    const fresh=await readPins(cli,scope,page);
    const same=equal(fresh,pins);
    await cli.requireDocument('pcb',t);
    const ok=post.status==='MATCH'&&preserved&&same&&result?.sent===true&&result.accepted===true;
    save({...log,pending:!ok,post,preserved,same,result});
    return {...summary,placed:placedModels(after.b.Component,{...options.parts,...screening.checked}),modelPending:[...screening.pending,...deferred],
      verifyImport:screening.remapped.map(r=>r.ref),
      status:ok?'SYNCED':'RECOVER',post,force,preserved,sourceUnchanged:same,
      imported:ok,next:ok?'核对装配、保存并采集新快照，原 survey 不复用':'先回读并核实客户端差异，不重复导入'};
  });
}
