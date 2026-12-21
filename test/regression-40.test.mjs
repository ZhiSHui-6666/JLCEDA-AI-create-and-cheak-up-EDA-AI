import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pairGeometry} from '../lib/pcb-joint.mjs';
import {jointLayout,probeLayout} from '../lib/pcb-session.mjs';
import {checkBoardEdge} from '../lib/pcb-outline.mjs';
import {refreshKeepouts,routingReview} from '../lib/pcb-routing-plan.mjs';
import {checkRoutingCall} from '../lib/mcp-http.mjs';
import {advance} from '../tools/pcb-progress.mjs';
const read=n=>JSON.parse(readFileSync(new URL('../examples/pcb-'+n+'.json',import.meta.url)));
const board=()=>[read('joint'),read('joint-stack'),read('joint-input'),{version:1,branches:{}}];

test('原理图版式修复不能清页，允许只读核对',()=>{
  assert.throws(()=>checkRoutingCall('eda.sch_Document.deleteSchematicPage("P4")'));
  assert.doesNotThrow(()=>checkRoutingCall('eda.sch_Document.getCurrentDocumentInfo()'));
});

test('引出预算驱动真实联合寻路，经 45 度收拢后按原间距检查，障碍不被绕过',()=>{
  const [b,s,p,st]=board();
  const spec=s.highSpeed.pairs[1];
  for(const pad of b.Pad)if(pad.Net===spec.n)pad.Y=171.5;
  const rat=b.rats.items.find(r=>r.net===spec.n);
  rat.start.y=rat.end.y=171.5;
  spec.minGapMil=4;spec.maxGapMil=12;
  spec.breakout={sourceMil:14,targetMil:14,evidence:'合成样例，单端最大引出长度'};
  const r=jointLayout(st,b,s,{...p,width:5});
  assert.equal(r.status,'JOINT-ONLY',JSON.stringify(r.failures)??r.reason);
  const paired=st.joint.parts.filter(a=>a.net.startsWith('DQS'));
  assert.equal(paired.length,2);
  for(const part of paired)assert.equal(part.method,'paired-entry');
  assert.deepEqual(pairGeometry(...paired,spec).issues,[]);
  b.Line.push({id:'block',Net:'block',Layer:1,StartX:90,EndX:90,StartY:125,EndY:190,LineWidth:6});
  const attempt=jointLayout({version:1,branches:{}},b,s,p);
  assert.equal(attempt.status,'BLOCKED');
});
test('进度和布线账本拒绝跨工程复用，旧授权不随目标漂移',()=>{
  const [b,s,p,state]=board();
  jointLayout(state,b,s,p);
  const progress=advance(null,b,'confirm','合成确认',['CK_P'],s);
  b.target={...b.target,projectId:'other'};
  assert.throws(()=>advance(progress,b,'status'),/其他工程/);
  assert.throws(()=>probeLayout(state,b,s,p),/其他工程/);
});
test('两极不能异层，换层处不能用引出段豁免，完整长度差照常执行',()=>{
  const p={width:4,points:[[0,0,1],[8,8,1],[108,8,1],[116,0,1]]};
  const n={width:4,points:[[0,31.5,1],[8,23.5,1],[108,23.5,1],[116,31.5,1]]};
  const spec={minGapMil:4,maxGapMil:12,maxDeltaMm:.15};
  const codes=(q=n)=>pairGeometry(p,q,spec).issues.join(' ');
  assert.match(codes(),/PAIR_GAP/);
  spec.breakout={sourceMil:12,targetMil:12,evidence:'合成例，按焊盘引出几何设置'};
  assert.equal(codes(),'');
  assert.match(codes({...n,points:n.points.map(([x,y])=>[x,y,2])}),/PAIR_LAYER/);
  const short=structuredClone(n);short.points[0][1]=5;
  assert.match(codes(short),/PAIR_GAP/);
  const bow=structuredClone(n);bow.points.splice(2,0,[48,45,1]);
  assert.match(codes(bow),/PAIR_GAP/);assert.match(codes(bow),/PAIR_SKEW/);
  const via=q=>({...q,points:[...q.points,[116,q.points.at(-1)[1],16],[160,q.points.at(-1)[1],16]]});
  assert.match(pairGeometry(via(p),via(n),{...spec,maxViaOffsetMil:20}).issues.join(),/PAIR_VIA/);
  spec.breakout.sourceMil=200;
  assert.match(codes(),/PAIR_ENTRY/);
  delete spec.breakout.evidence;
  assert.throws(()=>codes(),/PAIR_ENTRY/);
});
test('端点预算不可行时先诊断，完成后续独立试算且不签发失败凭据',()=>{
  const [b,s,p,st]=board();
  s.highSpeed.pairs[0].maxGapMil=12;
  const r=jointLayout(st,b,s,p);
  assert.match(r.blocked,/PAIR_ENTRY/);assert.ok(r.attempts.length>1);
  assert.equal(st.joint,undefined);
  assert.equal(Object.values(st.branches).some(a=>Object.values(a.cache).some(t=>t.net==='CK_P')),false);
});
test('矩形加安装孔能检出 Y 方向错误，移件后旧禁孔和旧通道失效',()=>{
  const [b,s]=board();
  const poly=polygon=>({Layer:11,Polygon:{polygon}});
  b.Polyline=[poly(['R',0,0,300,200,0,0]),poly(['CIRCLE',12,12,4])];
  assert.ok(checkBoardEdge(b).issues.length);
  b.Polyline[0].Polygon.polygon[2]=200;
  assert.equal(checkBoardEdge(b).issues.length,0);
  const spec={keepouts:{fixed:[[60,60,66,66]],marginMil:2,evidence:'合成焊盘余量'}};
  const draft=refreshKeepouts(b,s,spec);
  assert.equal(draft.routingPlan.viaKeepouts.length,b.Pad.length+2);
  b.Pad[1].X++;
  assert.match(routingReview(b,draft,[1,16,2]).missing.join(),/KEEPOUT_STALE/);
  const fresh=refreshKeepouts(b,draft);
  assert.ok(!routingReview(b,fresh,[1,16,2]).missing.join().includes('KEEPOUT_STALE'));
  assert.deepEqual(fresh.routingPlan.viaKeepouts.slice(0,2),[[60,60,66,66],[8,8,16,16]]);
  assert.throws(()=>refreshKeepouts(b,s),/固定禁孔/);
});
