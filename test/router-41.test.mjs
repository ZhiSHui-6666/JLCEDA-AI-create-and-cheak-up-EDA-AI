import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {runEngine,compact,protocol} from '../lib/router-engine.mjs';
import {startSurvey,nextJoint,verifiedPreview} from '../lib/pcb-session.mjs';
import {sameXY,endpointCoverage,processMasks,profile,disk,expanded,hitsCurve,capsule} from '../lib/router-geometry.mjs';
import {negotiate} from '../lib/router-negotiate.mjs';
import {inventoryProof,applyDelta} from '../lib/pcb-readback.mjs';
import {cases,recordDecision} from '../lib/router-cases.mjs';

const read=n=>JSON.parse(readFileSync(new URL('../examples/pcb-'+n+'.json',import.meta.url),'utf8'));
function fixture(n='joint'){
  return {mode:'solve',board:read(n),stack:read(n+'-stack'),state:{version:1,branches:{}},
    input:n==='joint'?{joint:read('joint-input')}:{}};
}
test('飞线端点的回读误差不改变物理净距，模糊或失配需单列',()=>{
  const f=fixture('bga'),pt=f.board.rats.items[0].start;
  pt.x+=.045;pt.y-=.049;
  assert(sameXY(0,0,.045,.049));
  const r=runEngine({...f,mode:'analyze'});
  assert.equal(r.fanout.devices[0].proposed,1);
  assert.equal(r.coverage.unmatched,0);
  f.board.Pad.push({...f.board.Pad.find(p=>p.X===102&&p.Y===60),id:'other'});
  assert.equal(endpointCoverage(f.board).ambiguous,1);
  f.board.Pad.pop();pt.x+=.12;
  assert.equal(endpointCoverage(f.board).unmatched,1);
  assert(runEngine(f).issues.some(t=>t.includes('ENDPOINT_MISSING')));
});
test('圆铜、胶囊线段精确相交，固定开窗和缺证据区维持原有禁孔范围',()=>{
  const c=disk(0,0,5);
  assert(!hitsCurve([4,4],[6,4],c[profile]));
  assert(hitsCurve([4,4],[6,4],expanded(c,1)[profile]));
  assert(hitsCurve([0,8],[8,0],capsule(0,0,8,8,.01)[profile]));
  const b={Pad:[{X:0,Y:0,Pad:['ELLIPSE',8,8]}]},box=[-5,-5,5,5];
  const cfg={viaKeepouts:[box,box],padRevision:'r',keepouts:{roundOpenings:true,fixed:[box],marginMil:1}};
  assert(!processMasks(b,cfg)[1][profile]);
  cfg.keepouts.evidence='synthetic';
  const shapes=processMasks(b,cfg);
  assert(!shapes[0][profile]);assert.equal(shapes[1][profile][4],5);
  cfg.keepouts.marginMil=2;assert(!processMasks(b,cfg)[1][profile]);
});
test('多层续布保留旧铜并同时指出平面冲突和缺少的规划',()=>{
  const f=fixture();delete f.stack.routingPlan;
  f.board.Pour.push({id:'plane',Layer:15,Net:'POWER'});
  const original=structuredClone(f.board),r=runEngine(f);
  assert.equal(r.status,'INCOMPLETE');
  for(const code of ['LAYER_CONFLICT','PLAN_REQUIRED'])assert(r.issues.some(t=>t.startsWith(code)));
  assert.equal(r.work.searches,0);assert.deepEqual(f.board,original);
});
test('全局容量不包含参考层，粗网格和重排预算有界',()=>{
  const f=fixture();
  f.input.global={maxCells:1,tileMil:20,rounds:2};
  const r=runEngine({...f,mode:'analyze'}).channels;
  assert.equal(r.expanded,1);assert(r.unplanned>0);
  assert(!r.layers.some(t=>t.layer===15));
  f.input.global.rounds=9;assert.throws(()=>runEngine(f),/GLOBAL_LIMIT/);
});
test('时钟缺引出依据时保留局部诊断，复用同版失败结果',()=>{
  const f=fixture();f.stack.highSpeed.pairs[0].maxGapMil=10;
  const a=runEngine(f),b=runEngine(f);
  assert.equal(a.status,'BLOCKED');assert(!f.state.joint);
  assert(a.joint.failures[0].blocked.startsWith('PAIR_ENTRY'));
  assert(a.joint.completed>0);assert.equal(b.work.searches,0);
  assert(a.advice.some(t=>t.code==='PAIR_ENTRY'&&t.observed));
});
test('差分正负极不能用两条单端主干代替',()=>{
  const f=fixture(),p=f.stack.highSpeed.pairs.shift();
  for(const [i,net] of [p.p,p.n].entries())f.stack.routingPlan.trunks.push({
    net,source:p.source[i],targets:p.targets.map(a=>a[i]),topology:'chain'});
  const r=runEngine(f);
  assert.equal(r.issues.filter(t=>t.startsWith('PAIR_REQUIRED')).length,2);
  assert.deepEqual(r.pairDrafts[0].targets,p.targets);
  assert.equal(r.pairDrafts[0].maxDeltaMm,null);
  assert.equal(f.stack.highSpeed.pairs.length,1);
  assert.equal(r.work.searches,0);assert(!f.state.joint);
});
test('时钟、链形主干、选通先试算，复用原账本逐支路交接',()=>{
  const f=fixture(),{state,board,stack}=f,original=structuredClone(board);
  const r=runEngine(f);
  assert.equal(r.status,'READY-FOR-REVIEW');assert.equal(r.joint.count,8);
  assert(r.joint.reports[0].methods.includes('paired-track'));
  assert.deepEqual(r.joint.reports.map(x=>x.type),['pair','trunk','pair']);
  assert.throws(()=>nextJoint(state,board,stack),/survey/);
  const again=runEngine(f);
  assert.equal(again.work.searches,0);assert.equal(again.work.reused,8);
  assert.equal(state.decisions.length,1);
  startSurvey(state,board,stack);
  assert.equal(nextJoint(state,board,stack).net,'CK_P');
  assert.equal(runEngine({...f,mode:'next'}).net,'CK_P');
  assert.throws(()=>runEngine({...f,mode:'next',input:{net:'A7'}}),/JOINT_ORDER/);
  state.joint.cursor=1;assert.equal(runEngine(f).status,'RECOVER');
  state.joint.parts[0].net='changed';assert.throws(()=>nextJoint(state,board,stack),/STALE/);
  assert.deepEqual(original,board);
});
test('普通支路无需模型编写坐标，必须持有同版通道和可验证凭据',()=>{
  const f={...fixture(),board:read('local'),stack:read('routing-stack'),input:{}};
  const next=()=>runEngine({...f,mode:'next'});
  assert.throws(next,/SURVEY/);
  const r=runEngine(f);
  assert.equal(r.status,'READY-FOR-REVIEW',JSON.stringify(compact(r)));
  startSurvey(f.state,f.board,f.stack);
  const p=next();
  assert.equal(p.status,'PREVIEW');assert.equal(p.net,'DATA');assert.equal(p.event,'CACHE');
  verifiedPreview(f.state,f.board,f.stack,p);
  assert.deepEqual(f.board.Line,read('local').Line);
  f.board.Pad[0].X++;assert.throws(next,/SURVEY/);
});
function addBus(f){
  const {board:b,stack:s}=f,members=[];
  for(const [k,y] of [177,192].entries()){
    const net='DQ'+k,num=String(k+6);
    for(const c of b.Component.slice(0,2)){
      const primitiveId='add'+k;c.Pads.push({primitiveId});
      b.Pad.push({id:c.id+primitiveId,PadNumber:num,X:c.X,Y:y,Layer:1,Rotation:0,Pad:['RECT',8,8],Net:net});
      s.routingPlan.viaKeepouts.push([c.X-5,y-5,c.X+5,y+5]);
    }
    b.rats.items.push({net,start:{x:40,y},end:{x:150,y}});b.rats.total++;
    s.routingPlan.groups[2].nets.push(net);members.push([net,'U1.'+num,'U2.'+num]);
  }
  s.highSpeed.groups=[{name:'BYTE',members,maxSpreadMm:.5}];
}
test('字节组成员共享通道、临时障碍和组内长度检查',()=>{
  const f=fixture();addBus(f);
  const r=runEngine(f);
  assert.equal(r.status,'READY-FOR-REVIEW',JSON.stringify(compact(r)));
  assert.equal(r.joint.count,10);
  assert.equal(r.joint.reports.filter(t=>t.bus==='BYTE').length,2);
});
test('同优先级局部回退保留时钟，受害网络无法恢复时撤销整次试算',()=>{
  const jobs=['CLK','A3','A7'].map((id,i)=>({id,priority:i?1:0,nets:[id]}));
  for(const rollback of [false,true]){
    const r=negotiate(jobs,{routes:[]},(job,parts)=>{
      const id=job.id;
      if(id==='A7'&&parts.includes('A3'))return {blocked:'busy',nearby:['CLK','A3']};
      if(id==='A3'&&parts.includes('A7')&&rollback)return {blocked:'still busy'};
      return {parts:[id],pads:[]};
    });
    assert.deepEqual(r.negotiations[0].displaced,['A3']);
    assert.equal(r.negotiations[0].restored,rollback);
    assert.deepEqual(r.reports.map(t=>t.id),rollback?['CLK','A3']:['CLK','A7','A3']);
    assert.equal(r.status,rollback?'BLOCKED':'JOINT-ONLY');
    if(rollback)assert(!r.parts);
  }
  assert.throws(()=>negotiate(jobs,{routes:[]},()=>{},{maxRipups:100}),/LIMIT/);
});
test('增量签名覆盖未改动对象，拒绝身份冲突、错版和缺测',async()=>{
  const {board:b}=fixture();
  const proof=await inventoryProof(b);assert.match(proof,/^[a-f0-9]{64}$/);
  const p={ids:['line'],delta:{before:proof,Line:[{id:'line'}],Via:[],rats:b.rats,drc:b.drc}};
  const c=applyDelta(b,p,proof);
  assert.equal(await inventoryProof(c,p.ids),proof);
  assert.throws(()=>applyDelta(c,p,proof),/DELTA_ID/);
  c.Pad[0].X+=.01;assert.notEqual(await inventoryProof(c,p.ids),proof);
  assert.throws(()=>applyDelta(c,p,'stale'),/DELTA_MISMATCH/);
  delete c.Poured;assert.equal(await inventoryProof(c),null);
});
test('多模型入口仅输出 JSON，决策库支持模块检索和本地有界历史',()=>{
  const a=JSON.parse(execFileSync(process.execPath,['tools/route-engine.mjs','cases','差分时钟']));
  assert.equal(a.protocol,protocol);assert(a.items.some(t=>t.observed));
  assert(cases('BGA_EXIT').length>0);
  const f=fixture();f.input.apply=true;assert.throws(()=>runEngine(f),/ENGINE_INPUT/);
  for(let k=0;k<105;k++)recordDecision(f.state,{k});
  assert.equal(f.state.decisions.length,100);assert.equal(f.state.decisions[0].seq,6);
});
