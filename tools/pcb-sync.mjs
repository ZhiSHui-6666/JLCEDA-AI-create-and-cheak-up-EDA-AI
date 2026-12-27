#!/usr/bin/env node
import {parseArgs} from 'node:util';
import {connect,runMain} from '../lib/eda.mjs';
import {workspace,readFileSync,prepareOutput,writeFileSync} from '../lib/workspace.mjs';
import {readLinkedPins,preparePcb,focusBound} from './workspace.mjs';
import {syncBoard} from '../lib/pcb-sync.mjs';

runMain(import.meta.url,async()=>{
  const {values:v}=parseArgs({options:{page:{type:'string'},parts:{type:'string'},out:{type:'string'},
    apply:{type:'boolean'},'from-schematic':{type:'boolean'},'create-if-missing':{type:'boolean'},
    'ack-cancel':{type:'boolean'},'force-supported':{type:'boolean'}}});
  if(v['ack-cancel']&&v.apply)throw Error('核对取消时不能同时导入');
  if(v.out)prepareOutput(v.out,{exclusive:true});
  const parts=v.parts?JSON.parse(readFileSync(v.parts,'utf8').replace(/^\uFEFF/,'')):undefined;
  if(v.parts&&(!parts||typeof parts!=='object'||Array.isArray(parts)))throw Error('选型表应为按位号索引的对象');
  if(v['create-if-missing']&&!v['from-schematic'])throw Error('建板需要 --from-schematic');
  if(v['from-schematic']){
    if(!v.apply)throw Error('从原理图进入 PCB 需 --apply。单独预览差异用 use-pcb 后执行 pcb-sync');
    const scope=workspace.status(),t=scope?.target;
    if(!t)throw Error('请先绑定本轮要转换的原理图');
    if(t.kind==='schematic'){
      const link=await preparePcb({parts,project:t.projectId,document:t.documentId,session:t.sessionId,
        'create-if-missing':v['create-if-missing']});
      if(!link.pcb.pcbId)throw Error('同一 Board 缺 PCB，建板任务可加 --create-if-missing');
      await focusBound(await connect({sessionId:t.sessionId}),workspace,'use-pcb');
    }
  }
  const r=await syncBoard(await connect(),workspace,readLinkedPins,
    {apply:v.apply,page:v.page,ackCancel:v['ack-cancel'],parts,forceSupported:v['force-supported']});
  if(v.out)writeFileSync(v.out,JSON.stringify(r,null,2)+'\n',{flag:'wx'});
  const compact=p=>p&&({...p,added:p.added.length,changes:p.changes.length,blocked:p.blocked.slice(0,6),
    missing:p.missing.slice(0,6),examples:p.changes.slice(0,3)});
  console.log(JSON.stringify({...r,plan:compact(r.plan),post:compact(r.post),out:v.out},null,2));
  return ['MATCH','SYNCED','RECOVERED','CANCELLED','INITIAL','INCREMENTAL'].includes(r.status)?0:2;
});
