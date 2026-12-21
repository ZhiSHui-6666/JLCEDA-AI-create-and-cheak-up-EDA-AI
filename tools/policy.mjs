#!/usr/bin/env node
// Offline release audit. No editor access and no project-directory scan.
import {readFileSync,existsSync,readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {policy,decide} from '../lib/policy.mjs';
const base=new URL('../',import.meta.url);
const read=f=>readFileSync(new URL(f,base),'utf8').replace(/\r/g,'');
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const stages=['layout','routing','release'];
const valid=s=>typeof s==='string'&&s.trim().length>0;
export function validate(p){
  const errors=[],ids=new Set(),unique=new Set();
  for(const level of ['P0','P1','P2','P3']){
    const v=p.priorities[level];
    if(!Array.isArray(v)||v.some(s=>!stages.includes(s))||v.length!==new Set(v).size||
       (level==='P0'||level==='P1'?v.length!==3:level==='P2'?v.length!==1||v[0]!=='release':v.length!==0))
      errors.push('优先级阶段冲突 '+level);
  }
  for(const r of p.rules){
    if(!/^[A-Z][A-Z0-9_]+$/.test(r.id)||ids.has(r.id))errors.push('重复或非法规则 '+r.id);
    if(unique.has(r.reason))errors.push('重复原因 '+r.id);
    ids.add(r.id);unique.add(r.reason);
    if(!/^P[0-3]$/.test(r.priority)||!valid(r.reason)||!valid(r.scope)||
        !Array.isArray(p.recovery[r.recovery])||!p.recovery[r.recovery].length||
        !p.recovery[r.recovery].every(valid))errors.push('缺阶段、范围、依据或恢复策略 '+r.id);
    if(Object.keys(r).some(k=>!['id','priority','reason','scope','recovery'].includes(k)))
      errors.push('未知字段或私设前置条件 '+r.id);
    if(r.priority==='P0'&&p.exceptions[r.id])errors.push('硬约束不得豁免 '+r.id);
  }
  for(const [id,e] of Object.entries(p.exceptions)){
    if(!ids.has(id)||id!=='MODEL_ALIGNMENT'||e.stage!=='routing'||e.scope!=='assembly'||e.purpose!=='test')
      errors.push('例外扩大范围 '+id);
  }
  for(const id of ['IDENTITY','DESTRUCTIVE','SHORT','VIA_INSIDE','BOARD_EDGE'])
    if(!p.rules.some(r=>r.id===id&&r.priority==='P0'))errors.push('关键保护缺失 '+id);
  for(const id of ['SILK_OPENING','SILK_COLLISION'])
    if(!p.rules.some(r=>r.id===id&&r.priority==='P2'))errors.push('丝印阶段错误 '+id);
  if(!ids.has('UNKNOWN')||!p.exceptions.MODEL_ALIGNMENT)errors.push('缺兜底或授权定义');
  return errors;
}
// Compare reviewed policy and prescriptive sentences, including additions to existing skills.
export function snapshot(){
  const list=JSON.parse(read('tools/github-files.json'));
  const skills=list.filter(f=>f.endsWith('/SKILL.md'));
  const live=readdirSync(new URL('.dsh/skills/',base),{withFileTypes:true})
    .filter(d=>d.isDirectory()&&existsSync(new URL('.dsh/skills/'+d.name+'/SKILL.md',base)))
    .map(d=>'.dsh/skills/'+d.name+'/SKILL.md');
  if(live.some(f=>!skills.includes(f)))throw Error('存在未加入发布审查的 Skill');
  const version=JSON.parse(read('package.json')).version.split('.').slice(0,2).join('.');
  const active=['AGENTS.md','docs/release-'+version+'.md',...skills,
    ...list.filter(f=>f.startsWith('docs/')&&f.endsWith('.md')&&!f.startsWith('docs/release-'))];
  const directives={};
  for(const path of active){
    const lines=read(path).split(/[。\n]/).map(v=>v.trim()).filter(v=>/必须|不得|禁止|不允许|强制|不能|才可|才能|停下|停止|暂停|阻断|等待.*确认|先征|授权|审批|只允许|严禁|\b(?:must|forbid|stop|require|never)\b/i.test(v));
    directives[path]={count:lines.length,hash:digest(lines.sort())};
  }
  // Compare the guard sites too, so a changed gate cannot hide behind unchanged prose.
  for(const path of list.filter(f=>/^(lib|tools)\/.*\.(mjs|py)$/.test(f))){
    if(path==='tools/policy.mjs')continue;
    const lines=read(path).split('\n').map(l=>l.trim()).filter(l=>
      /throw (?:new )?Error|raise \w+Error|\b(?:issues|blockers|missing)\.(?:push|append)|\b(?:BLOCKED|INCOMPLETE|approval|requireDocument|unauthorized|REJECTED)\b/.test(l));
    if(lines.length)directives[path]={count:lines.length,hash:digest(lines.sort())};
  }
  return {constitution:digest(read('CONSTITUTION.md')),policy:digest(policy),directives};
}
export function changes(prev,now){
  const errors=[];
  if(prev.constitution!==now.constitution)errors.push('最高原则有变化，说明影响并复核');
  if(prev.policy!==now.policy)errors.push('策略变更，复核优先级、作用范围及回归用例');
  for(const f of new Set([...Object.keys(prev.directives),...Object.keys(now.directives)])){
    const a=prev.directives[f],b=now.directives[f];
    if(a?.hash!==b?.hash)errors.push('约束或代码判定变化 '+f+' '+(a?.count??0)+' → '+(b?.count??0));
  }
  return errors;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [command='check',code,stage]=process.argv.slice(2);
  if(command==='explain')console.log(JSON.stringify(decide(code,stage),null,2));
  else if(command==='snapshot')console.log(JSON.stringify(snapshot(),null,2));
  else{
    if(!['check','conflicts'].includes(command))throw Error('check | conflicts | snapshot | explain CODE STAGE');
    const errors=validate(policy);
    if(command==='check')errors.push(...changes(JSON.parse(read('policy/reviewed.json')),snapshot()));
    console.log(JSON.stringify({command,rules:policy.rules.length,errors},null,2));
    if(errors.length)process.exitCode=1;
  }
}
