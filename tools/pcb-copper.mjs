#!/usr/bin/env node
import {parseArgs} from 'node:util';
import {readFileSync,writeFileSync} from '../lib/workspace.mjs';
import {runMain} from '../lib/eda.mjs';
import {findCases,copperData,readData} from '../lib/copper-library.mjs';
import {draftCopper,planReview} from '../lib/copper-plan.mjs';
import {copperReview} from '../lib/pcb-copper.mjs';

runMain(import.meta.url,async()=>{
  const {values:v,positionals:[cmd,arg]}=parseArgs({allowPositionals:true,
    options:Object.fromEntries(['role','stage','stack','out','limit','layers','layer'].map(name=>[name,{type:'string'}]))});
  const read=file=>JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''));
  const save=o=>writeFileSync(v.out,JSON.stringify(o,null,2)+'\n',{flag:'wx'});
  const print=o=>console.log(JSON.stringify(o,null,2));
  const limit=Number(v.limit??3);
  if(!Number.isInteger(limit)||limit<1||limit>10)throw Error('limit 需为 1–10');
  const rules=copperData('rules'),bad=copperData('counterexamples');
  if(v.role&&!rules.some(t=>t.role===v.role))throw Error('未知用途，先查 rules');
  if(cmd==='cases'){
    for(const k of ['layers','layer'])if(v[k]!=null&&(!Number.isInteger(+v[k])||+v[k]<1))
      throw Error('层数或铜层 ID 无效');
    print(findCases(arg,v.role,limit,v));return 0;
  }
  if(cmd==='show'){
    const row=copperData('cases').cases.find(x=>x.id===arg);
    if(!row)throw Error('请用 cases 返回的唯一案例编号');
    const board=readData('public/'+row.source+'.json');
    print({...row,evidence:'source-only',unit:board.unit,outlineSource:board.pours[row.definition-1][2]});return 0;
  }
  if(['rules','why'].includes(cmd)){
    const rows=cmd==='rules'?rules.filter(t=>!v.role||t.role===v.role):bad.filter(t=>
      (!arg||t.code===arg)&&(!v.stage||t.stage===v.stage));
    if(!rows.length)throw Error('未找到该规则或反例');
    print(rows);return 0;
  }
  if(!['plan','check'].includes(cmd)||!arg||!v.stack)
    throw Error('pcb-copper.mjs cases [关键词] [--role 用途 --layers 层数 --layer 层ID] | show 编号 | rules | why [代码] | plan 快照 --stack 决策 [--out 草案] | check 快照 --stack 决策 --stage plan|placement|final [--out 报告]');
  const b=read(arg),s=read(v.stack);
  if(cmd==='plan'){
    const {draft,...hints}=draftCopper(b,s);
    const review=planReview(b,draft,'plan');
    if(v.out)save(draft);
    print({status:'DRAFT',out:v.out,...hints,review,draft:v.out?undefined:draft});return 0;
  }
  if(!v.stage)throw Error('check 必须指定 --stage plan|placement|final');
  const result=v.stage==='final'?copperReview(b,s):planReview(b,s,v.stage);
  const status=result.issues.length?'BLOCKED':result.missing.length?'INCOMPLETE':'OK';
  const fixes=bad.filter(x=>[...result.issues,...result.missing].some(m=>m.startsWith(x.code+' '))).slice(0,3);
  const report={...result,stage:v.stage,status,fixes,scope:'仅铺铜检查，仍需完整 PCB 门禁和人工工艺复核'};
  if(v.out)save(report);
  print(v.out?{status,stage:v.stage,out:v.out,fixes,issues:result.issues.slice(0,5),missing:result.missing.slice(0,5)}:report);
  return status==='BLOCKED'?1:status==='INCOMPLETE'?2:0;
});
