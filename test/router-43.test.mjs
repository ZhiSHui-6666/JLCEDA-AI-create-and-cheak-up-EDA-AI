// Run with node --test. All fixtures and ledgers stay in memory.
// Reads only the supplied synthetic examples. No bridge, file writes or EDA project.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runEngine,compact} from '../lib/router-engine.mjs';
import {jointLayout,startSurvey} from '../lib/pcb-session.mjs';
const read=name=>JSON.parse(readFileSync(new URL('../examples/pcb-'+name+'.json',import.meta.url),'utf8'));
const fresh=()=>({branches:{},version:1});

function setup25(threeLimits){
  // Extend the four-layer fixture with 22 separated multi-drop trunks.
  const b=read('joint'),s=read('joint-stack'),p=read('joint-input');
  const cfg=s.routingPlan;cfg.bounds[3]=850;
  for(let j=0;j<22;j++){
   const y=200+28*j,num=6+j,n='CA'+j;
   const refs=b.Component.map((c,k)=>{
    const pin='p'+(num-1);
    c.Pads.push({primitiveId:pin});
    b.Pad.push({...b.Pad[0],id:c.id+pin,X:c.X,Y:y,Net:n,PadNumber:String(num)});
    cfg.viaKeepouts.push([c.X-6,y-6,c.X+6,y+6]);
    if(k)b.rats.items.push({net:n,start:{x:b.Component[k-1].X,y},end:{x:c.X,y}});
    return c.Designator+'.'+num;
   });
   cfg.groups[1].nets.push(n);
   cfg.trunks.push({net:n,source:refs[0],targets:refs.slice(1),topology:'chain',maxPathMm:7});
  }
  b.rats.total=b.rats.items.length;
  b.Line.push({id:'barrier',Net:'SENSE',Layer:1,StartX:88,StartY:0,EndX:88,EndY:34,LineWidth:7});
  // The extra obstruction is on L1 only. All component rotations remain zero.
  p.byNet={CK_P:{bounds:[0,0,300,65]}};
  // To test dispatch only, induce three deterministic search-limit failures.
  if(threeLimits)for(const n of ['A7','CA0','CA1'])p.byNet[n]={maxStates:1};
  return {b,s,p};
}


for(const extra of [false,true])test('25 项联合队列，含额外限额 '+extra,()=>{
  const {b,s,p}=setup25(extra),st=fresh(),original=structuredClone(b);
  const a=jointLayout(st,b,s,p);
  const state=fresh(),r=runEngine({mode:'solve',board:b,stack:s,input:{joint:p},state});
  for(const result of [a,r.joint]){
    assert.equal(result.attempts.length,25);
    assert.equal(result.untried.length,0);
    assert.equal(result.completed,extra?21:24);
    assert.equal(result.failures.length,extra?4:1);
    assert.equal(result.coverage.attempted,25);
    assert.equal(result.coverage.complete,false);
    assert.equal(result.failures[0].check.cause,'TRANSITION_COUNT');
    assert.deepEqual(result.failures[0].check.nLayers,[1]);
  }
  assert.equal(st.joint,undefined);
  assert.equal(state.joint,undefined);
  assert.deepEqual(compact(r).joint.untried,[]);
  assert.equal(compact(r).joint.failedIds.length,extra?4:1);
  assert.deepEqual(b,original);
  const inspect=jointLayout(st,b,s,{...p,inspect:['CA18','CA19']});
  assert.equal(inspect.status,'INSPECT-ONLY');
  assert.deepEqual(inspect.untried,[]);
  assert.equal(st.joint,undefined);
});
function narrow(){
  // Synthetic opening between two guarded segments on a zero-via branch.
  const b=read('local'),s=read('routing-stack'),p=read('routing-probe');
  const line=b.Line[0]; b.Line=[{...line,StartX:74,EndX:74,EndY:50.5},{...line,id:'guard2',StartX:74,EndX:74,StartY:73.5}];
  s.routingPlan.groups[0].maxVias=0;s.routingPlan.groups[0].layers=[1,16];

  return {b,s,p};
}
test('狭缝在同一账本自动换通道，复跑只复用，不增加搜索数',()=>{
 const {b,s}=narrow(),state=fresh();
 const solve=()=>runEngine({mode:'solve',board:b,stack:s,state});
 const first=solve(),again=solve();
 assert.equal(first.probes[0].status,'PROBE-ONLY',JSON.stringify(first.probes));
 assert.equal(first.work.searches,2);
 assert.equal(again.work.searches,0);
 assert.equal(again.work.reused,2);
 assert.equal(again.ready.status,'OK');
});
test('两档网格失败只算一次策略，旧账本按缓存修正，不重置已用额度',()=>{
 const {b,s,p}=narrow(),state=fresh();
 const run=grids=>runEngine({mode:'solve',board:b,stack:s,state,input:{autoRetry:false,probes:[{...p,grids,maxVias:0}]}});
 run([8,4]);
 const row=Object.values(state.branches)[0];
 assert.equal(row.failures,1);
 const left=row.left;
 delete row.countUnit; row.failures=3;
 assert.equal(run([8,4]).work.searches,0);
 assert.equal(row.failures,1);
 assert.equal(row.left,left);
 assert.equal(run([6,2]).ready.status,'OK');
 assert.ok(row.left<left);
});

test('成对换层同步复核正负极，两端禁孔和配对上限仍生效',()=>{
 const board=read('joint'),stack=read('joint-stack');
 board.Line.push({id:'wall',Net:'SENSE',Layer:1,StartX:94,StartY:0,EndX:94,EndY:200,LineWidth:4});
 stack.routingPlan.via={diameter:10,hole:5,cost:8};
 stack.copperTraces=[...(stack.copperTraces??[]),{net:'SENSE',evidence:'fixture'}];
 const run=state=>runEngine({mode:'solve',board,stack,state,input:{grids:[10,5],maxStates:18000}});
 const st=fresh(),r=run(st);
 assert.equal(r.status,'READY-FOR-REVIEW');
 const ck=r.joint.reports[0];
 assert.deepEqual(ck.methods.slice(0,2),['paired-track','paired-track']);
 assert.deepEqual(ck.checks[0].pLayers,[1,16,1]);
 assert.deepEqual(ck.checks[0].nLayers,[1,16,1]);
 assert.equal(st.joint.parts[0].vias.length,2);
 stack.highSpeed.pairs[0].maxViaOffsetMil=10;
 const tight=fresh();assert.equal(run(tight).status,'BLOCKED');assert.ok(!tight.joint);
 stack.highSpeed.pairs[0].maxViaOffsetMil=26;
 stack.routingPlan.viaKeepouts.push([0,0,300,200]);
 const mask=fresh();assert.equal(run(mask).status,'BLOCKED');assert.ok(!mask.joint);
});

test('整组试算失败不沿用旧的可提交队列，定向诊断不影响既有队列',()=>{
 const b=read('joint'),s=read('joint-stack'),st=fresh();
 assert.equal(jointLayout(st,b,s,{}).status,'JOINT-ONLY');
 const bad={access:{'U1.1':[0,0,1]}};
 jointLayout(st,b,s,{...bad,inspect:['CK_P']});
 assert.ok(st.joint);
 const res=jointLayout(st,b,s,bad);
 assert.match(res.reason,/ACCESS/);
 assert.equal(res.completed,2);
 assert.equal(st.joint,undefined);
});

test('预算不足单列未试任务，不签发部分联合队列',()=>{
 const b=read('joint'),s=read('joint-stack'),state=fresh();
 s.routingPlan.budgets={probe:{maxSearches:1,maxStates:8,maxMs:500}};
 const r=runEngine({mode:'solve',board:b,stack:s,state});
 assert.equal(r.status,'BLOCKED');
 assert.ok(r.joint.coverage.untried>0);
 assert.ok(r.work.searches<=1&&r.work.expanded<=8);
 assert.equal(state.joint,undefined);
});

test('小批量代表试算不会卡在首个失败组，同版剩余组继续',()=>{
 const b=read('local'),s=read('routing-stack'),state=fresh();
 s.routingPlan.groups[0].maxVias=0;
 s.routingPlan.groups.push({id:'aux',nets:['AUX'],layers:[1],critical:true,maxVias:0});
 for(const x of [30,90]){
   b.Pad.push({...b.Pad[0],id:'aux'+x,Net:'AUX',X:x,Y:22});
   s.routingPlan.viaKeepouts.push([x-7,15,x+7,29]);
 }
 b.rats.items.push({net:'AUX',start:{x:30,y:22},end:{x:90,y:22}});
 b.rats.total++;
 const first={...read('routing-probe'),maxVias:0,autoRetry:false,grids:[10]};
 const run=input=>runEngine({mode:'solve',board:b,stack:s,state,input:{maxProbes:1,...input}});
 assert.equal(run({probes:[first]}).probes[0].status,'BLOCKED');
 const second=run({});
 assert.equal(second.probes[0].net,'AUX');
 assert.equal(second.probes[0].status,'PROBE-ONLY');
 assert.notEqual(second.ready.status,'OK');
});

test('普通支路受阻后 next 自动取合法备选，显式点名时不换网',()=>{
 const board=read('local'),stack=read('routing-stack'),state=fresh();
 const cfg=stack.routingPlan;
 cfg.groups[0].maxVias=0;
 cfg.groups[0].critical=false;
 cfg.groups.push({id:'aux',nets:['AUX'],layers:[1],critical:true,maxVias:0});
 for(const x of [30,90]){
   board.Pad.push({...board.Pad[0],id:'aux'+x,Net:'AUX',X:x,Y:22});
   cfg.viaKeepouts.push([x-7,15,x+7,29]);
 }
 board.rats.items.push({net:'AUX',start:{x:30,y:22},end:{x:90,y:22}});
 board.rats.total++;
 const aux={...read('routing-probe'),net:'AUX',start:[30,22,1],end:[90,22,1],layers:[1],maxVias:0};
 const r=runEngine({mode:'solve',board,stack,state,input:{probes:[aux],autoProbe:false}});
 assert.equal(r.ready.status,'OK',JSON.stringify(r.ready));
 startSurvey(state,board,stack);
 const first={...read('routing-probe'),maxVias:0,autoRetry:false,grids:[10]};
 state.sampleInputs.rows.unshift(first);
 const next=input=>runEngine({mode:'next',board,stack,state,input});
 const a=next({net:'DATA'});
 assert.equal(a.net,'DATA');assert.equal(a.status,'BLOCKED');
 const b=next({});
 assert.equal(b.status,'PREVIEW');assert.equal(b.net,'AUX');
 assert.equal(b.deferred[0].net,'DATA');
});
