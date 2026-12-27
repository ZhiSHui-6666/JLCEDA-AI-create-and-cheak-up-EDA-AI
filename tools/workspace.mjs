#!/usr/bin/env node
import {parseArgs} from 'node:util';
import {readFileSync,statSync} from 'node:fs';
import {extname} from 'node:path';
import {runMain,connect} from '../lib/eda.mjs';
import {workspace,outputPath,writeFileSync} from '../lib/workspace.mjs';
import {navigationCode,identityCode,sheetNetlistCode,schematicPcbCode} from '../lib/live-scope.mjs';


// No editor writes here. Rebind only after a second independent identity read.
export async function focusBound(cli,store,command,documentId){
  const prior=store.status(),bound=prior?.target;
  if(!bound||bound.sessionId!==cli.session.sessionId||!bound.board||!bound.schematicId)
    throw Error('先核对绑定会话、Board 和原理图');
  const pcb=command==='use-pcb';
  if(pcb){
    documentId=prior.drawing?.pcbId;
    if(!documentId)throw Error('先运行 from-schematic 核对同一 Board 的 PCB');
    if(bound.kind==='pcb'&&bound.documentId===documentId){
      const live=await cli.exec(identityCode);
      if(['documentId','board','schematicId','projectId','kind'].some(k=>live[k]!==bound[k])||live.pcbId!==documentId)
        throw Error('SCOPE-BLOCKED 当前 PCB 与原理图所属 Board 或绑定文档不符');
      return prior;
    }
  }else if(command!=='focus'||bound.kind!=='schematic'||prior.drawing||!documentId){
    throw Error('仅直接编辑的图册可用 focus --document 页UUID，原图只读时用 netlist');
  }
  const placed=await cli.exec(navigationCode,75000,{action:pcb?'use':'sheet',documentId});
  const actual={...await cli.exec(identityCode),sessionId:cli.session.sessionId};
  const expected={...bound,documentId,kind:pcb?'pcb':'schematic'};
  if(['projectId','board','schematicId','documentId','kind'].some(k=>actual[k]!==expected[k]||placed?.[k]!==expected[k])||
    actual.pcbId!==placed.pcbId||pcb&&actual.pcbId!==documentId)
    throw Error('SCOPE-BLOCKED 切页后归属变化，未更新绑定');
  return store.bind(expected,actual,bound.documentId,{related:pcb,expectedScope:prior});
}
export async function readLinkedPins(cli,scope,documentId){
  const t=scope.target;
  if(t.kind==='schematic')return cli.exec(sheetNetlistCode,120000,{documentId});
  const live=await cli.exec(identityCode);
  const manual=live.kind==='schematic'&&live.documentId===documentId;
  if(!manual)await cli.exec(navigationCode,75000,{action:'peek',documentId});
  try{
    return await cli.exec(sheetNetlistCode,120000,{documentId});
  }finally{
    if(!manual)await cli.exec(navigationCode,75000,{action:'restore',documentId:t.documentId,source:documentId});
  }
}

import {projectProfile,systemReview} from '../lib/design-audit.mjs';
export async function preparePcb(v){
    const cli=await connect({sessionId:v.session});
    const identify=async()=>({...await cli.exec(identityCode),sessionId:cli.session.sessionId});
    const actual=await identify();
    if((v.project&&v.project!==actual.projectId)||(v.document&&v.document!==actual.documentId)||
       (v.kind&&v.kind!==actual.kind))throw Error('活动文档与传入参数不符');
    if(actual.kind!=='schematic')
      throw Error('请在指定工程打开已有原理图页');
    const original=workspace.status();
    const s=workspace.fromSchematic(actual,v);
    const directory='Projects/'+s.name;
    const pins=await cli.exec(sheetNetlistCode,120000);
    if(!pins||!Object.keys(pins).length)throw Error('未取得原理图逐脚网表');
    const now=await identify();
    if(['sessionId','projectId','documentId','schematicId','board'].some(k=>now[k]!==actual[k]))
      throw Error('导出期间身份变化，请核对现场');
    const out=directory+'/pins-'+Date.now()+'.json';
    writeFileSync(out,JSON.stringify(pins,null,2)+'\n',{flag:'wx'});
    const system=systemReview(pins,projectProfile(),v.parts);
    if(system.issues.length&&v['create-if-missing']){
      if(!original?.drawing)workspace.bind(actual,now,actual.documentId,{expectedScope:s});
      throw Error('SYSTEM_INCOMPLETE '+system.issues.join(' / ')+'。补全图或配置别名，继续独立页。');
    }
    const {board,projectId,schematicId,pcbId}=s.drawing;
    const inspect=create=>cli.exec(schematicPcbCode,120000,{projectId,documentId:actual.documentId,board,schematicId,pcbId,create});
    let pcb=await inspect(false);
    if(pcb?.missing&&v['create-if-missing']){
      try{
        writeFileSync(directory+'/pcb-create-attempt-'+schematicId+'.json',JSON.stringify({projectId,board,schematicId,time:new Date().toISOString()})+'\n',{flag:'wx'});
      }catch(err){
        if(err.code==='EEXIST')throw Error('本轮已尝试创建，请核对工程树，勿重复建板');
        throw err;
      }
      pcb=await inspect(true);
    }
    if(!pcb?.pcbId&&!pcb?.missing)throw Error('未取得 PCB 状态');
    if(pcb.pcbId){
      workspace.rememberPcb(actual,pcb.pcbId);
      const record={projectId,board,schematicId,pcbId:pcb.pcbId,page:actual.documentId,session:cli.session.sessionId,out};
      if(pcb.created)writeFileSync(directory+'/pcb-created-'+pcb.pcbId+'.json',JSON.stringify(record),{flag:'wx'});
    }
    return {mode:'design',directory,board,schematicId,out,pins:Object.keys(pins).length,pcb,
      next:pcb.pcbId?'运行 node tools/workspace.mjs use-pcb 自动打开并核对关联板':'尚无 PCB，可用 --create-if-missing 在此 Board 创建'};
}

const usage='workspace.mjs status | task --until schematic|placement|routing --instruction 本轮要求 | focus --document 页UUID | identify [--session ID] | bind [--session ID --project UUID --document UUID --kind pcb|schematic --name 项目名] | from-schematic [--session ID --project UUID --name 项目名 --create-if-missing] | use-pcb [--session ID] | init --name 项目名 | netlist --document 图页UUID --out 引脚.json | read 文件 [--start 行 --limit 行] | check 文件 [--write]';
runMain(import.meta.url,async()=>{
  const {values:v,positionals:[mode='status',file,...extra]}=parseArgs({allowPositionals:true,
    options:{...Object.fromEntries(['name','mode','until','instruction','session','project','document','kind','from','start','limit','out'].map(n=>[n,{type:'string'}])),
      write:{type:'boolean'},'create-if-missing':{type:'boolean'}}});
  const print=value=>console.log(JSON.stringify(value,null,2));
  if(extra.length||Boolean(file)!==['check','read'].includes(mode))throw Error(usage);
  if(v.mode&&v.mode!=='design')throw Error(usage);
  if(v['create-if-missing']&&mode!=='from-schematic')throw Error(usage);
  if(mode==='task'){
    const s=workspace.review(v.until,v.instruction);
    print({status:'BOUND',target:s.target,review:s.review??null,limitOnly:true});
    return 0;
  }
  if(mode==='focus'||mode==='use-pcb'){
    const scope=workspace.status();
    if(!scope?.target||v.session&&v.session!==scope.target.sessionId||v.project&&v.project!==scope.target.projectId||
       v.kind&&v.kind!==(mode==='focus'?'schematic':'pcb')||mode==='use-pcb'&&v.document&&v.document!==scope.drawing?.pcbId)
      throw Error('切页需要已绑定目标且身份一致');
    const cli=await connect({sessionId:scope.target.sessionId});
    const bound=await focusBound(cli,workspace,mode,v.document);
    print({status:'BOUND',directory:'Projects/'+bound.name,target:bound.target});
    return 0;
  }
  if(mode==='from-schematic'){
    print(await preparePcb(v));return 0;
  }else if(mode==='status'){
    const scope=workspace.status();
    print({status:scope?.target?'BOUND':scope?'OFFLINE':'UNBOUND',directory:scope?'Projects/'+scope.name:null,scope});
  }else if(mode==='init'){
    print(workspace.init(v));
  }else if(mode==='identify'||mode==='bind'){
    const cli=await connect({sessionId:v.session});
    const actual={...await cli.exec(identityCode),sessionId:cli.session.sessionId};
    if(mode==='identify')print(actual);
    else{
      const expected={sessionId:v.session??actual.sessionId,projectId:v.project??actual.projectId,
        documentId:v.document??actual.documentId,kind:v.kind??actual.kind};
      const s=workspace.bind(expected,actual,v.from,v);
      print({status:'BOUND',directory:'Projects/'+s.name,target:s.target});
    }
  }else if(mode==='netlist'){
    const scope=workspace.status();
    if(!scope?.target||!v.document||!v.out?.endsWith('.json'))throw Error(usage);
    if(scope.target.kind==='schematic'&&v.document!==scope.target.documentId)throw Error('请核对已打开的原理图页');
    outputPath(v.out);
    const cli=await connect({sessionId:scope.target.sessionId});
    const pins=await readLinkedPins(cli,scope,v.document);
    if(!pins||!Object.keys(pins).length)throw Error('引脚网表缺测');
    writeFileSync(v.out,JSON.stringify(pins,null,2)+'\n',{flag:'wx'});
    print({status:'READ-ONLY',pins:Object.keys(pins).length,out:v.out});
  }else if(mode==='check'||mode==='read'){
    if(mode==='read'&&v.write)throw Error(usage);
    const path=workspace.check(file,v.write);
    if(mode==='check')print({status:'IN-SCOPE',access:v.write?'write':'read'});
    else{
      const start=Number(v.start??1),limit=Number(v.limit??80);
      if(!Number.isSafeInteger(start)||start<1||!Number.isInteger(limit)||limit<1||limit>200)throw Error('有效起始行和 1–200 行');
      if((!['.gitignore','.gitattributes','LICENSE'].includes(file)&&!/^\.(?:md|txt|jsonl?|csv|mjs|js|py|tsv|ya?ml)$/i.test(extname(path)))||statSync(path).size>2*1024*1024)
        throw Error('仅查看小型文本，快照请用专项工具提取摘要');
      const text=readFileSync(path,'utf8').split(/\r?\n/).slice(start-1,start-1+limit).join('\n');
      console.log(text.slice(0,12000));
    }
  }else throw Error(usage);
  return 0;
});
