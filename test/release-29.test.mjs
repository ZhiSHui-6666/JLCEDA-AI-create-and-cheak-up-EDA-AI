import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readData,copperData} from '../lib/copper-library.mjs';
import {routingReview,draftRouting,fanout} from '../lib/pcb-routing-plan.mjs';
import {signalLayers,survey,searchStats,planBranch} from '../lib/pcb-strategy.mjs';
import {recordVerifiedSave,startSurvey,runBranch,probeLayout,routeReadiness,compilePreview,routeEvidence} from '../lib/pcb-session.mjs';
const read=n=>JSON.parse(readFileSync(new URL('../examples/pcb-'+n+'.json',import.meta.url)));
const setup=()=>[read('local'),read('routing-stack'),read('routing-probe'),{version:1,branches:{}}];
const review=(b,s)=>routingReview(b,s,signalLayers(b,s));
const codes=r=>[...r.issues,...r.missing].join(' ');
test('公开资料按实际层汇总，器件脚表、网络提示及待核证据分离',()=>{
  const db=readData('public/index.json'),cs=copperData('cases').cases;
  for(const c of db.boards){
    assert.equal(c.profile.grade,c.stats.routedNets?'Q1':'Q0');
    assert.equal(c.profile.byLayer.reduce((n,x)=>n+x.segments,0),c.stats.lines+c.stats.arcs);
    assert.ok(c.profile.byLayer.every(t=>Object.values(t.segmentsByRole).reduce((n,x)=>n+x,0)===t.segments));
  }
  const rk=db.boards.find(c=>c.chip==='RK3066'&&c.stats.routedNets);
  assert.ok(rk.profile.bgaPinCounts.includes(453));
  assert.ok(rk.profile.byLayer[0].bgaNetViaEnds>0);
  for(const [basis,n] of [['pin-map',16],['review',15],['name-only',156]])
    assert.equal(cs.filter(r=>r.basis===basis).length,n);
  assert.ok(cs.filter(c=>c.basis==='review').every(c=>c.hint==='unknown'));
});
test('拥塞分层统计，通孔投影逐层计数，返回分组和依据待补的草案',()=>{
  const [b,s]=setup();
  const r=survey(b,s);
  assert.deepEqual(r.layers,[1,16,2]);
  assert.equal(r.byLayer[0].peak.layer,1);
  assert.equal(r.byLayer[1].assigned,1);
  assert.ok(r.byLayer[1].peak.tracks===0&&r.byLayer[0].peak.tracks>0);
  assert.equal(r.byLayer[2].peak,undefined);
  b.Via.push({Net:'GND',X:160,Y:30,Diameter:15,ViaType:0});
  assert.ok(survey(b,s).byLayer.every(t=>t.peak));
  delete s.routingPlan;
  const draft=draftRouting(b,s,survey(b,s));
  assert.ok(draft.routingPlan.groups[0].nets.includes('DATA'));
  assert.equal(draft.routingPlan.groups[0].maxVias,null);
  assert.match(codes(review(b,s)),/PLAN_REQUIRED/);
});
test('组别、相邻参考面、内电层、实际用层与备用层都受约束',()=>{
  const [b,s,p]=setup(),cfg=s.routingPlan,g=cfg.groups[0];
  assert.equal(review(b,s).status,'OK');
  assert.throws(()=>planBranch(b,s,{...p,layers:[1,2]},{}),/GROUP_LAYER/);
  g.layers=[15,1];assert.match(codes(review(b,s)),/GROUP_LAYER/);
  g.layers=[1,16];cfg.references[16]=1;
  assert.match(codes(review(b,s)),/REFERENCE/);
  cfg.references[16]=15;
  cfg.groups.push({...g,id:'x'});assert.match(codes(review(b,s)),/GROUP_DUP/);
  cfg.groups[1].nets=['ALT'];s.highSpeed={pairs:[{p:'DATA',n:'ALT'}]};
  assert.match(codes(review(b,s)),/GROUP_SPLIT/);
  b.Line.push({...b.Line[0],Net:'DATA',Layer:2});assert.match(codes(review(b,s)),/GROUP_LAYER/);
});
test('既有过孔占用网络预算，异网通道及实际过孔受保护',()=>{
  const [b,s,p]=setup(),g=s.routingPlan.groups[0];
  b.Via.push({Net:'DATA',X:80,Y:20,Diameter:16});
  assert.equal(planBranch(b,s,p,{}).status,'BLOCKED');
  g.maxVias=0;assert.match(codes(review(b,s)),/VIA_BUDGET/);
  g.maxVias=2;g.layers=[1,16];g.box=[120,20,160,90];g.exclusive=true;
  assert.match(codes(review(b,s)),/CORRIDOR/);
});
test('BGA 内球先短引出再下孔，禁孔覆盖或开窗缺测时不给虚假出口',()=>{
  const b=read('bga'),s=read('bga-stack'),q=s.routingPlan,original=JSON.stringify(b);
  let r=review(b,s);
  assert.equal(r.fanout.devices[0].pitchMil,32);
  const exit=r.fanout.exits[0];
  assert.equal(exit.kind,'via');assert.equal(exit.target,16);
  assert.notDeepEqual(exit.to,[102,60]);assert.equal(JSON.stringify(b),original);
  q.viaKeepouts.push(q.bounds);
  const blocked=routeReadiness(null,b,s);
  assert.match(codes(blocked),/BGA_EXIT/);
  assert.equal(blocked.fanout.exits.length,0);
  delete q.maskEvidence;assert.match(codes(review(b,s)),/VIA_RULE|BGA_RULES/);
  q.maskEvidence='synthetic';b.Component[0].Pads.push({primitiveId:'bad'});
  assert.ok(fanout(b,s,[1,16]).missing.length);
});
test('布局试算无提交凭据，成功缓存可复用，变更几何与规则后失效',()=>{
  const [b,s,p,st]=setup();
  assert.equal(routeReadiness(st,b,s).status,'INCOMPLETE');
  assert.throws(()=>probeLayout(st,b,s,{...p,end:[110,60,1]}),/飞线/);
  const r=probeLayout(st,b,s,p);
  assert.equal(r.status,'PROBE-ONLY');assert.equal(r.receipt,undefined);
  assert.deepEqual(r.layers,[1,16]);
  assert.equal(routeReadiness(st,b,s).status,'OK');
  assert.equal(probeLayout(st,b,s,p).event,'CACHE');
  assert.equal(searchStats(st).searches,1);
  assert.equal(searchStats(st).stages.probe.reused,1);
  startSurvey(st,b,s);const branch=runBranch(st,b,s,p);
  assert.equal(branch.event,'CACHE');assert.equal(branch.expanded,0);
  assert.ok(compilePreview(st,b,s,branch).length);
  assert.match(routeEvidence(st,b,s),/装配/);
  b.Line[0].StartX+=10;assert.match(codes(routeReadiness(st,b,s,{baseline:true})),/PROBE_STALE/);
  b.Line[0].StartX-=10;s.routingPlan.clearanceMil++;
  assert.equal(routeReadiness(st,b,s).status,'INCOMPLETE');
});
test('阶段上限跨分支有效，重放不计新搜索，局部失败保留证据',()=>{
  const [b,s,p,st]=setup();
  s.routingPlan.budgets.probe.maxSearches=1;
  assert.equal(probeLayout(st,b,s,p).event,'PROBE');
  assert.equal(probeLayout(st,b,s,p).event,'CACHE');
  const next=probeLayout(st,b,s,{...p,grids:[15,5]});
  assert.equal(next.stop,'stage-budget');
  assert.equal(routeReadiness(st,b,s).status,'OK');
  assert.equal(searchStats(st).stages.probe.searches,1);
  assert.equal(searchStats(st).stages.probe.stops,1);
  assert.equal(searchStats(st).searches,1);
});
test('双层普通板保留简明流程，密集球阵缺规划不会放行',()=>{
  const [b,s]=setup();b.copperCount=2;
  assert.equal(routingReview(b,{},[1,2]).required,false);
  b.Component=read('bga').Component;
  assert.match(codes(routingReview(b,{},[1,2])),/PLAN_REQUIRED/);
});

test('六层和八层按物理层序与相邻参考面分配，备用层不越组',()=>{
  for(const size of [6,8]){
    const [b,s,p]=setup(),cfg=s.routingPlan;
    s.existingLayers=s.layers=b.copperCount=size;
    b.rules.name='JLCPCB Capability('+size+' Layers Board)';
    const order=[1,...Array.from({length:size-2},(_,i)=>15+i),2];
    const d=(1.6-.07-.018*(size-2))/(size-1);
    b.stack.layers=[];b.layerList=[];
    for(const layerId of order){
      const outer=layerId<3,ref=!outer&&layerId%2===1;
      if(!outer)s.layerRoles[layerId]=ref?'reference':'signal';
      if(layerId!==1)b.stack.layers.push({kind:'dielectric',thickness:d});
      b.stack.layers.push({kind:'copper',layerId,thickness:outer ? .035 : .018});
      b.layerList.push({id:layerId,type:ref?'PLANE':'SIGNAL',layerStatus:1});
      if(ref&&layerId!==15)s.copperPlan.push({...s.copperPlan[0],layer:layerId});
    }
    Object.assign(s.physicalSpec,{order,copperUm:order.map(id=>id<3?35:18),dielectricMm:Array(size-1).fill(d)});
    const inner=order.at(-2);
    cfg.references[inner]=inner-1;cfg.groups[0].layers=p.layers=[inner,1];
    const plan=survey(b,s);
    assert.deepEqual(plan.layers,order.filter(id=>id<3||id%2===0));
    assert.deepEqual(plan.assignments[0].alternatives.map(a=>a.layer),[1]);
    assert.equal(review(b,s).status,'OK');
    const r=planBranch(b,s,p,{});
    assert.equal(r.status,'PREVIEW');
    assert.deepEqual([...new Set(r.points.map(pt=>pt[2]))],[1,inner]);
    cfg.references[inner]=15;
    assert.match(codes(review(b,s)),/REFERENCE/);
  }
});
test('球阵只为飞线端点分配出口，过孔已用尽或缺焊盘接入层时不放行',()=>{
  const b=read('bga'),s=read('bga-stack'),g=s.routingPlan.groups[0];
  b.Pad[0].Net='DATA';
  assert.equal(review(b,s).fanout.exits.length,1);
  b.Via.push({Net:'DATA',X:200,Y:50,Diameter:16});
  g.maxVias=1;
  assert.equal(review(b,s).fanout.exits.length,0);
  assert.match(codes(routeReadiness(null,b,s)),/BGA_EXIT/);
  g.layers=[16];
  assert.match(codes(review(b,s)),/GROUP_LAYER/);
});
test('更改走线后只有对应的已验证保存才沿用布局试算',()=>{
  const [b,s,p,st]=setup();
  probeLayout(st,b,s,p);startSurvey(st,b,s);
  const candidate=runBranch(st,b,s,p),after=structuredClone(b);
  after.Line.push({...b.Line[0],id:'new',Net:p.net,StartX:30,StartY:60,EndX:40,EndY:60});
  assert.equal(startSurvey(structuredClone(st),after,s).routing,'INCOMPLETE');
  recordVerifiedSave(st,b,s,candidate,after);
  assert.equal(startSurvey(st,after,s).routing,'OK');
  after.Line[1].EndX+=1;
  assert.equal(startSurvey(st,after,s).routing,'INCOMPLETE');
});
