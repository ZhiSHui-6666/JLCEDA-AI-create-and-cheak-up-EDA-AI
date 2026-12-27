#!/usr/bin/env node
import {readFileSync, writeFileSync, workspace, prepareOutput} from '../lib/workspace.mjs';
import {parseArgs} from 'node:util';
import {isDeepStrictEqual as equal} from 'node:util';
import {connect,runMain} from '../lib/eda.mjs';
import {managePages} from '../lib/pages.mjs';
import {focusBound} from './workspace.mjs';

export function checkPage(before,after,{only=[],wire}={}){
  const issues=[],changed=[];
  if(!before.target?.projectId||!before.target.documentId||before.target.kind!=='schematic'||
    !equal(before.target,after.target)||before.width!==after.width||before.height!==after.height)
    issues.push('工程、原理图、图页 UUID、页名或尺寸变化');
  for(const k of ['rects','lines','texts','unowned','flags']){
    if(!Array.isArray(before[k])||!equal(before[k],after[k]))issues.push('冻结图元变更或缺测 '+k);
  }
  if(before.missing?.length||after.missing?.length)issues.push('可见标注缺测');
  for(const key of ['parts','wires']){
    if(!Array.isArray(before[key])||!Array.isArray(after[key]))issues.push('缺少图元清单 '+key);
    const group=sheet=>{
      const rows=new Map();
      for(const r of sheet[key]??[]){
        if(!r.id||key==='parts'&&rows.has(r.id))issues.push('图元 ID 缺失或重复 '+key);
        if(!rows.has(r.id))rows.set(r.id,[]);
        rows.get(r.id).push(r);
      }
      return rows;
    };
    const a=group(before),b=group(after);
    if(key==='parts'&&!a.size)issues.push('原始页面无器件');
    if(!equal([...a.keys()].sort(),[...b.keys()].sort()))issues.push('不可增删、替换图元 '+key);
    for(const [id,rows] of a){
      const next=b.get(id);
      if(!next||equal(rows,next))continue;
      changed.push(id);
      if(key==='wires'){
        if(id!==wire||!rows[0].net||next.some(w=>w.net!==rows[0].net))issues.push('未授权线组或改变网络 '+id);
      }else{
        const p=rows[0],q=next[0];
        if(!only.includes(p.ref)||p.ref!==q.ref||!equal(p.selection,q.selection)||
          p.subPartName!==q.subPartName||!equal(p.pins.map(t=>t.n).sort(),q.pins.map(t=>t.n).sort()))
          issues.push('非目标器件、身份或引脚改变 '+id);
      }
    }
  }
  return {status:issues.length?'BLOCKED':changed.length?'SCOPE-ONLY':'NO-CHANGE',changed,issues};
}
runMain(import.meta.url,async()=>{
  const {values:v,positionals:[mode,old,now]}=parseArgs({allowPositionals:true,options:{
    names:{type:'string'},stay:{type:'boolean'},name:{type:'string'},uuid:{type:'string'},create:{type:'boolean'},only:{type:'string'},wire:{type:'string'},out:{type:'string'}}});
  const read=p=>JSON.parse(readFileSync(p,'utf8').replace(/^\uFEFF/,''));
  if(v.out)prepareOutput(v.out,{exclusive:true});
  let r;
  if(mode==='compare'&&old&&now&&!v.create)
    r=checkPage(read(old),read(now),{only:v.only?.split(','),wire:v.wire});
  else if(['list','rename','batch','ensure'].includes(mode)&&!old){
    const cli=await connect();
    r=await managePages(cli,workspace,focusBound,mode,v);
  }else throw Error('用法 sch-page.mjs list | ensure --name 页名 [--uuid 已登记UUID] [--create] [--stay] | batch --names P2,P3 [--create] | rename --uuid 页UUID --name 新页名 | compare 原始.json 现场.json');
  if(v.out)writeFileSync(v.out,JSON.stringify(r,null,2),{flag:'wx'});
  console.log(JSON.stringify(r,null,2));
  return r.focusIssue||r.status==='PENDING'?2:r.status==='BLOCKED'?1:['NO-CHANGE','CHECK_NAME'].includes(r.status)?2:0;
});
