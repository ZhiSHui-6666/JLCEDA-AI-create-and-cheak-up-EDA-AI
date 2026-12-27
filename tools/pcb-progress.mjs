#!/usr/bin/env node
import {routeReadiness,routingKey} from '../lib/pcb-session.mjs';
import {planReview} from '../lib/copper-plan.mjs';
import {digest as traceHash} from '../lib/pcb-strategy.mjs';
import { createHash } from 'node:crypto';
import {guardStage} from '../lib/task.mjs';
import {workspace,prepareOutput,readFileSync, outputPath} from '../lib/workspace.mjs';
import {writeFileSync, renameSync} from 'node:fs';
import { runMain } from '../lib/eda.mjs';
import { decideStack } from '../lib/pcb-stack.mjs';
import { reviewQuality } from '../lib/pcb-quality.mjs';

function identity(b){
  if(!b.target?.projectId||!b.target?.documentId||b.target.kind!=='pcb'||!b.Component?.length||
    !b.Pad?.length||!Array.isArray(b.Polyline)||!b.stack||!b.rules) throw Error('需要具备工程、PCB、布局和规则信息的快照');
  const rows=(data,keys)=>data.map(p=>JSON.stringify(keys.map(k=>p[k]))).sort();
  const hash=createHash('sha256').update(JSON.stringify([
    rows(b.Component,['id','Designator','ManufacturerId','X','Y','Rotation','Layer','Footprint']),
    rows(b.Pad,['id','PadNumber','X','Y','Layer','Rotation','Net','Pad','Hole','Metallization']),
    rows(b.Polyline,['Layer','Polygon']),b.stack,b.rules,b.copperCount,
    (b.layerList??[]).filter(l=>['SIGNAL','PLANE'].includes(l.type)&&[1,2].includes(l.layerStatus))
      .map(l=>[l.id,l.type]).sort((a,c)=>a[0]-c[0])])).digest('hex');
  return {project:b.target.projectId,document:b.target.documentId,layout:hash};
}

// Key order and whitespace in the decision file carry no engineering meaning.
function decisionDigest(record){
  const data=JSON.stringify(record,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)
    ?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
  return createHash('sha256').update(data).digest('hex');
}

export function advance(state,board,action,note,net,decision){
  const key=identity(board);
  const digest=decision===undefined?undefined:decisionDigest(decision);
  if(state&&(state.project!==key.project||state.document!==key.document)) throw Error('进度属于其他工程或文档');
  const trace=n=>traceHash(['Line','Arc','Via'].map(k=>(board[k]??[]).filter(v=>v.Net===n).map(v=>traceHash(v)).sort()));
  const drift=(state?.done??[]).filter(n=>!state.frozen?.[n]||state.frozen[n]!==trace(n));
  if(drift.length&&action!=='confirm'){
    if(action==='status')return {...state,stage:'stale',next:'已完成网络发生变化，先核对差异 '+drift.slice(0,6).join(',')};
    throw Error('冻结网络已变化或旧版进度缺少基线 '+drift.join(','));
  }
  const changed=state&&key.layout!==state.layout;
  if(action==='status'){
    if(!state) throw Error('无项目进度');
    return changed?{...state,stage:'stale',next:'重新核对布局、板框、网络和规则，确认后重建队列'}:state;
  }
  if(typeof note!=='string'||!note.trim()) throw Error('缺少确认记录、实测证据或阻塞原因');
  const history=state?.history??[];
  let s=state?structuredClone(state):null;
  if(action==='confirm'){
    if(!Array.isArray(net)||!net.length||new Set(net).size!==net.length||
       net.some(n=>!n||!board.Pad.some(p=>p.Net===n))) throw Error('需要不重复且实际存在的待处理网络');
    s={...key,decisionDigest:digest,stage:'routing',pending:net,done:[],next:net[0]};
  }else{
    if(changed||!s) throw Error('布局未确认或已变化');
    if(action==='done'){
      if(s.decisionDigest!==digest)throw Error('层数或质量决策与布局确认记录不一致，请复核并重新确认队列');
      if(s.stage!=='routing'||s.pending[0]!==net) throw Error('非当前待办网络');
      if(board.rats?.hasMore!==false||!Array.isArray(board.rats.items)||board.rats.total!==board.rats.items.length||
         board.rats.items.some(item=>!(item.net||item.netName)||(item.net||item.netName)===net))
        throw Error('飞线明细缺测、不完整或当前网还有飞线');
      s.frozen??={};s.frozen[net]=trace(net);s.done.push(s.pending.shift());
      s.next=s.pending[0]??'复核剩余飞线、铺铜和全板门禁';
      if(!s.pending.length) s.stage='pour-review';
      delete s.blocker;
    }else if(action==='block') s.blocker=note;
    else throw Error('未知动作');
  }
  s.history=[...history,{time:new Date().toISOString(),session:board.sessionId,layout:key.layout,
    decisionDigest:s.decisionDigest,action,net,note}];
  return s;
}

runMain(import.meta.url,async()=>{
  const [file,snapshot,action='status',note,...nets]=process.argv.slice(2);
  if(!file?.endsWith('.progress.json')||!snapshot) throw Error('用法 <项目.progress.json> <最新快照.json> status|confirm|done|block [依据] [网络…]');
  const read=f=>JSON.parse(readFileSync(f,'utf8').replace(/^\uFEFF/,''));
  if(action==='confirm')guardStage(workspace.status(),'routing');
  if(action!=='status')prepareOutput(file);
  let state;
  try{state=read(file);}catch(err){if(err.code!=='ENOENT') throw err;}
  if(state&&!Array.isArray(state.history)) throw Error('不是 PCB 进度文件');
  const board=read(snapshot);
  let decision,deferred;
  if(['confirm','done'].includes(action)){
    const ledger=nets.indexOf('--state');
    const routingState=ledger<0?null:read(nets.splice(ledger,2)[1]);
    const pos=nets.indexOf('--stack');
    if(pos<0||!nets[pos+1])throw Error('确认或关闭网络需 --stack 层数决策.json 和 --assembly 快照');
    decision=read(nets.splice(pos,2)[1]);
    if(!decision||typeof decision!=='object'||Array.isArray(decision)||nets.includes('--stack'))
      throw Error('需要一份有效的层数和质量决策');
    if(action==='done'&&state?.decisionDigest!==decisionDigest(decision)){
      console.log(JSON.stringify({message:'原队列缺少决策摘要或层数与质量决策已变更，进度未更新。复核后重新确认队列'}));
      return 1;
    }
    const readiness=routeReadiness(routingState,board,decision,{baseline:action==='confirm',ongoing:action==='done'});
    const layers=decideStack(decision,board,{partial:true});
    const quality=reviewQuality(board,decision,true);
    deferred=quality.pending;
    const copper=planReview(board,decision);
    const independent=action==='confirm'?nets.length>0&&nets.every(n=>readiness.independent?.some(a=>a.net===n)):
      state?.deferred?.some(d=>d.code==='LIMITED_SCOPE'&&d.nets.includes(nets[0]))&&
      routingState?.saved?.independentNet===nets[0]&&routingState.saved.board===routingKey(board,decision);
    if(independent)deferred=[...deferred,{code:'LIMITED_SCOPE',nets,pending:readiness.missing}];
    if((readiness.status!=='OK'&&!independent)||copper.status!=='OK'||layers.status!=='OK'||quality.status!=='OK'){
      console.log(JSON.stringify({message:'当前检查未通过，进度未更新',layers:layers.status,quality:quality.status,copper,routing:readiness.status,routingFindings:[...readiness.issues,...readiness.missing].slice(0,6),
        pending:quality.pending.slice(0,5),requests:quality.requests,issues:quality.blockingIssues.slice(0,4),missing:quality.missing.slice(0,4)}));
      return [quality.status,layers.status,copper.status,readiness.status].includes('BLOCKED')?1:2;
    }
  }
  const result=advance(state,board,action,note,action==='confirm'?nets:nets[0],decision);
  if(deferred)result.deferred=deferred;
  if(action!=='status'){
    const tmp=file+'.'+process.pid+'.tmp';
    writeFileSync(tmp,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
    renameSync(tmp,file);
  }
  const {stage,next,pending,done,blocker}=result;
  console.log(JSON.stringify({stage,next,blocker,deferred:result.deferred?.slice(0,5),pending:pending.length,done:done.length,
    notice:'仅记录当前队列。恢复前复核已完成网络。全板仍需独立验收。'}));
  return stage==='stale'?1:0;
});
