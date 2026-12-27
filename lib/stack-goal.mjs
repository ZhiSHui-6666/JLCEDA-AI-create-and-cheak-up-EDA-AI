import {createHash} from 'node:crypto';
import {existsSync,readFileSync} from 'node:fs';
import {journal} from './project-flow.mjs';
import {workspace} from './workspace.mjs';
import {guardStage} from './task.mjs';
import {isDeepStrictEqual as equal} from 'node:util';

const sorted=x=>Array.isArray(x)?x.map(sorted):x&&typeof x==='object'?
  Object.fromEntries(Object.keys(x).sort().map(k=>[k,sorted(x[k])])):x;
export const digest=x=>createHash('sha256').update(JSON.stringify(sorted(x))).digest('hex');
const valid=n=>Number.isInteger(n)&&n>=2&&n<=32&&n%2===0;
const text=s=>typeof s==='string'&&s.trim().length>0;
const targetKey=t=>[t.projectId,t.board,t.schematicId??null,t.documentId];
const location=s=>'Projects/'+s.name+'/layer-goal-'+s.target.documentId+'.json';
export function currentGoal(store=workspace){
  const s=store.status();
  if(s?.target?.kind!=='pcb')return;
  const p=store.check(location(s));
  if(!existsSync(p))return;
  const g=JSON.parse(readFileSync(p,'utf8'));
  if(!equal(g.key,targetKey(s.target))||!valid(g.selected)||!valid(g.preferred)||!g.history?.length)
    throw Error('SCOPE-BLOCKED 层数目标与当前板不符');
  return g;
}
// The decision file can never replace this record. A change keeps the complete original request.
export async function registerGoal(store,input){
  const s=store.status(),t=s?.target;
  if(t?.kind!=='pcb'||!t.board)throw Error('先绑定目标 PCB 和 Board');
  guardStage(s,'placement');
  return journal(store,location(s),async(old,save)=>{
    const key=targetKey(t);
    if(!equal(store.status(),s)||old&&!equal(key,old.key))throw Error('SCOPE-BLOCKED 层数目标归属变化');
    const {preferred,alternatives=[],instruction,selected=preferred,fabricator,changeInstruction,comparison}=input;
    if(!valid(preferred)||!valid(selected)||!Array.isArray(alternatives)||!alternatives.every(valid)||!text(instruction))
      throw Error('目标须给出实际指令、首选和可比较层数');
    if(fabricator&&(!text(fabricator.source)||fabricator.layers!==selected||
      !fabricator.config||typeof fabricator.config!=='object'||!Object.keys(fabricator.config).length||
      Array.isArray(fabricator.config)))throw Error('需同层数板厂规则源和原配置');
    const record={key,preferred,alternatives,instruction,selected,
      rule:fabricator?{source:fabricator.source,layers:selected,hash:digest(fabricator.config)}:null};
    if(old){
      const {history,...was}=old;
      if(equal(was,record))return old;
      if(!text(changeInstruction)||changeInstruction===old.instruction)throw Error('保留初始目标，变更须记录新的明确依据');
      if(old.selected!==selected&&!text(comparison))throw Error('给出同板候选比较记录');
    }else if(selected!==preferred)throw Error('先登记原始首选目标，再比较替代层数');
    const g={...record,history:[...(old?.history??[]),{...record,changeInstruction,comparison,at:new Date().toISOString()}]};
    save(g);return g;
  });
}
export function checkGoal(b,record,goal,issues,missing){
  if(!goal)return;
  if(goal.key[0]!==b.target?.projectId||goal.key[3]!==b.target?.documentId||
     b.target?.board&&goal.key[1]!==b.target.board)issues.push('GOAL_TARGET 目标与快照不属于同板');
  if(record.layers!=null&&record.layers!==goal.selected||b.copperCount!=null&&b.copperCount!==goal.selected)
    issues.push('GOAL_DRIFT 初始 '+goal.preferred+' 层，当前批准 '+goal.selected+' 层，保留目标并比较候选');
  if(goal.rule&&(!b.rules?.config||goal.rule.hash!==digest(b.rules.config)||goal.rule.layers!==goal.selected))
    missing.push('RULE_PROOF 回读规则内容未匹配登记的板厂配置');
}
