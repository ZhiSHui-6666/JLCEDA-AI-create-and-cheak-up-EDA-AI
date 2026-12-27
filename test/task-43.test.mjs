import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync,existsSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {createWorkspace,prepareOutput} from '../lib/workspace.mjs';
import {scopedInvoke} from '../lib/live-scope.mjs';
import {copperCode} from '../lib/controlled.mjs';
import {savedGate,routeAction} from '../lib/autonomy.mjs';
import {stageAction,errorAction} from '../lib/task.mjs';
import {savedOutputFailure,verifyBatch} from '../tools/pcb-commit.mjs';
import {configConflict} from '../lib/eda.mjs';
import {withLedger} from '../lib/pcb-strategy.mjs';

const target={sessionId:'s',board:'Main',projectId:'x',documentId:'p1',kind:'schematic',schematicId:'sch'};
const pcb={...target,documentId:'board',pcbId:'board',kind:'pcb'};
const fixture=()=>mkdtempSync(resolve('_artifacts/demo/check-'));
import {mkdirSync} from 'node:fs';
mkdirSync('_artifacts/demo',{recursive:true});

test('验收点跨页保存，只限制后续阶段，主动扩大范围后可继续',()=>{
  const dir=fixture(),store=createWorkspace(dir);
  store.bind(target,target);
  store.review('schematic','先看图');
  const p2={...target,documentId:'p2'};
  store.bind(p2,p2,'p1');
  assert.equal(createWorkspace(dir).status().review.until,'schematic');
  assert.throws(()=>store.fromSchematic(p2),/REVIEW_BOUNDARY/);
  assert.throws(()=>store.bind(pcb,pcb),/REVIEW_BOUNDARY/);
  assert.throws(()=>store.review('placement'),/instruction/);
  store.review('placement','继续到布局');
  store.fromSchematic(p2);
  store.rememberPcb(p2,'board');
  const s=store.bind(pcb,pcb,null,{related:true});
  const invoke=code=>scopedInvoke({code,session:'s'},store.status());
  assert.equal(s.review.until,'placement');
  assert.doesNotThrow(()=>invoke('return eda.pcb_PrimitiveComponent.modify()'));
  assert.doesNotThrow(()=>invoke('return eda.pcb_PrimitivePour.getAll()'));
  assert.throws(()=>invoke('return eda.pcb_PrimitivePour.create()'),/REVIEW_BOUNDARY/);
  assert.throws(()=>invoke(copperCode),/REVIEW_BOUNDARY/);
  assert.equal(routeAction({status:'READY-FOR-REVIEW'},{status:'OK'},s).action,'REVIEW_AFTER_CHECKS');
  assert.equal(routeAction({status:'READY-FOR-REVIEW'},{status:'BLOCKED'},s).action,'FIX_CHECK');
  store.review('routing','布局已验收，继续布线');
  assert.equal(store.status().review,undefined);
  assert.doesNotThrow(()=>invoke(copperCode));
  assert.throws(()=>scopedInvoke({code:copperCode,session:'other'},store.status()),/SCOPE/);
});

test('单页通过不能代替整图。缺测、技术冲突、用户停点、旧配置分别处理',async()=>{
  const scope={review:{until:'schematic'}};
  const gate=await savedGate('schematic',async()=>({target,verdict:'SCHEMATIC-PAGE-PASS'}),target);
  assert.equal(gate.followUp.action,'NEXT_PAGE_OR_MERGE');
  assert.equal(stageAction('schematic',gate,scope).action,'NEXT_PAGE_OR_MERGE');
  assert.equal(stageAction('schematic',{status:'INCOMPLETE'},scope).action,'COLLECT_EVIDENCE');
  assert.equal(stageAction('schematic',{status:'BLOCKED'},scope).action,'REPAIR_LOCAL');
  assert.equal(stageAction('schematic',{status:'OK'},scope).action,'REVIEW_AFTER_CHECKS');
  assert.equal(stageAction('schematic',{status:'OK'}).action,'CONTINUE_IN_SCOPE');
  assert.equal(configConflict(pcb,{documentId:'board'}),undefined);
  assert.equal(errorAction(configConflict(pcb,{documentId:'p1'})).action,'VERIFY_PIN');
  assert.equal(errorAction('RECOVER').action,'READBACK');
});

test('BOM 账本和新目录可用，失败不能推进账本，缺 survey 给出恢复动作',()=>{
  const dir=fixture(),file=join(dir,'state.json'),report=join(dir,'new','out.json');
  writeFileSync(file,'\uFEFF{"version":1,"branches":{}}');
  const run=(mode,out)=>spawnSync(process.execPath,['tools/route-engine.mjs',mode,'examples/pcb-joint.json',
    '--stack','examples/pcb-joint-stack.json','--input','examples/pcb-joint-input.json','--state',file,'--out',out],{encoding:'utf8'});
  const r=run('solve',report);
  assert.equal(r.status,0,r.stdout+r.stderr);
  assert.equal(JSON.parse(readFileSync(report)).joint.coverage.passed,3);
  const before=readFileSync(file,'utf8');
  assert.equal(run('solve',report).status,1);
  assert.equal(run('solve',join(report,'bad.json')).status,1);
  assert.equal(readFileSync(file,'utf8'),before);
  assert.throws(()=>prepareOutput('lib/hidden.json',{exclusive:true}),/SCOPE/);
  const next=run('next',join(dir,'next.json'));
  assert.equal(next.status,1);
  assert.equal(JSON.parse(next.stdout).followUp.action,'REFRESH_SURVEY');
  assert.equal(existsSync(file+'.lock'),false);
  assert.equal(withLedger(file,(_,s)=>s.decisions.length),1);
});

test('同一线段反向回读等价，坐标偏移及错误网络依然拦截，保存后本地失败不重发',()=>{
  const b=JSON.parse(readFileSync('examples/pcb-local.json')),s=JSON.parse(readFileSync('examples/pcb-routing-stack.json'));
  const after=structuredClone(b);
  const item={kind:'line',layer:1,width:5,x:30,y:60,u:80,v:60};
  const line={id:'new',Net:'DATA',Layer:1,StartX:80,StartY:60,EndX:30,EndY:60,LineWidth:5};
  after.Line.push(line);
  const check=()=>verifyBatch(b,after,s,[item],['new'],'DATA');
  assert.doesNotThrow(check);
  line.EndX=30.2;assert.throws(check,/回读不一致/);
  line.EndX=30;line.Net='OTHER';assert.throws(check,/回读不一致/);
  const e=savedOutputFailure('DATA',new Error('disk full'),'snapshot');
  assert.equal(e.saved,true);assert.equal(e.followUp.action,'READBACK');
});
