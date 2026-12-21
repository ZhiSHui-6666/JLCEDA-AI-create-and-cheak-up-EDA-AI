#!/usr/bin/env node
import { createHash } from 'node:crypto';
import {readFileSync, inputPath} from '../lib/workspace.mjs';
import {existsSync, mkdirSync, writeFileSync, renameSync} from 'node:fs';
import { parseArgs } from 'node:util';
import { runMain } from '../lib/eda.mjs';

const base=new URL('../.dsh/memory/',import.meta.url);
const store=new URL('local/entries.json',base);
const read=f=>JSON.parse(readFileSync(f,'utf8').replace(/^\uFEFF/,''));
const stages=['design','schematic','placement','routing','pour','execution','review'];
const levels=['source-only','offline-verified','live-verified','deprecated'];
const normalize=x=>x.trim().toLowerCase().replace(/\s+/g,' ');
const validText=x=>typeof x==='string'&&x.trim().length>0&&x.length<=1200;

export function fingerprint(item){
  const {when,action,stage,tags,source}=item;
  if(!stages.includes(stage)||![when,action,source].every(validText)||!Array.isArray(tags)||!tags.length||
      tags.length>24||!tags.every(validText)) throw Error('需填写 stage、tags 数组、when、action、source');
  return createHash('sha256').update(JSON.stringify([stage,normalize(when),normalize(action)])).digest('hex').slice(0,16);
}

export function selectMemory(rows,{stage,tags='',limit=4,pending=false}={}){
  const words=normalize(tags).split(/[ ,，]+/).filter(Boolean);
  if(stage&&!stages.includes(stage)) throw Error('未知阶段');
  return rows.filter(r=>r.evidence!=='deprecated'&&(pending?r.evidence==='pending':r.evidence!=='pending')&&
    (!stage||r.stage===stage)).map(r=>{
      const text=normalize([r.when,r.action,...r.tags].join(' '));
      return {r,score:words.filter(w=>text.includes(w)).length};
    }).filter(v=>!words.length||v.score>0).sort((a,b)=>b.score-a.score).slice(0,limit).map(v=>v.r);
}

runMain(import.meta.url,async()=>{
  const {positionals:[mode='search',arg,level,proof],values}=parseArgs({allowPositionals:true,options:{
    stage:{type:'string'},tags:{type:'string'},limit:{type:'string'},pending:{type:'boolean'}}});
  const limit=Number(values.limit??4);
  if(!Number.isInteger(limit)||limit<1||limit>20) throw Error('limit 范围 1..20');
  const local=existsSync(inputPath(store))?read(store):[];
  const entries=[...read(new URL('entries.json',base)),...local];
  if(mode==='search'){
    console.log(JSON.stringify(selectMemory(entries,{...values,limit}),null,2));
    return 0;
  }
  let row;
  if(mode==='add'){
    const input=read(arg), id=fingerprint(input);
    const old=entries.find(e=>fingerprint(e)===id);
    if(old){console.log(JSON.stringify({duplicate:old.id,evidence:old.evidence}));return 0;}
    const {stage,tags,when,action,source}=input;
    row={id,stage,tags,when,action,source,evidence:'pending',reviews:[]};
    local.push(row);
  }else if(mode==='review'){
    row=local.find(r=>r.id===arg);
    if(!row||!levels.includes(level)||!validText(proof)) throw Error('review 需要本地 ID、证据等级和复核依据');
    row.reviews.push({from:row.evidence,to:level,proof,time:new Date().toISOString()});
    row.evidence=level;
  }else throw Error('用法 search [--stage ... --tags ... --pending] | add <输入.json> | review <id> <等级> <依据>');
  inputPath(store);
  mkdirSync(new URL('local/',base),{recursive:true});
  const tmp=new URL('local/entries.'+process.pid+'.tmp',base);
  writeFileSync(tmp,JSON.stringify(local,null,2)+'\n',{flag:'wx'});
  renameSync(tmp,store);
  console.log(JSON.stringify(row));
  return 0;
});
