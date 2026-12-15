import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { focus } from '../tools/pcb-focus.mjs';
import { place, route, crosses } from '../tools/pcb-plan.mjs';
import { advance } from '../tools/pcb-progress.mjs';
import { assessPcb } from '../tools/pcb-gate.mjs';
import { decideStack } from '../lib/pcb-stack.mjs';
import { snapshot } from '../tools/pcb-snapshot.mjs';
import { ratlines, drcSummary } from '../lib/pcb-checks.mjs';
import { audit } from '../tools/pcb-audit.mjs';

test('新板先评双层，显式要求与原板优先，整板自动布线需有依据',()=>{
  const base={scope:'new',evidence:'示例试排记录'};
  assert.equal(decideStack(base).layers,2);
  assert.equal(decideStack({...base,layers:4}).status,'BLOCKED');
  assert.equal(decideStack({...base,layers:4,trial:{constraint:'尺寸',evidence:'试排与回流核对',alternative:'调整扇出',benefit:'参考层连续'}}).status,'OK');
  assert.equal(decideStack({...base,requestedLayers:4,requestSource:'用户要求'}).layers,4);
  assert.equal(decideStack({...base,scope:'existing',existingLayers:4}).layers,4);
  assert.equal(decideStack({...base,scope:'existing',existingLayers:4,layers:2}).status,'BLOCKED');
  assert.equal(decideStack({...base,method:'board-auto'}).status,'BLOCKED');
  assert.equal(decideStack({...base,method:'board-auto',autoAuthorization:'用户要求'}).status,'BLOCKED');
  assert.equal(decideStack({scope:'new'}).status,'INCOMPLETE');
});
test('仅有物理铜层不能代表真实层数，拒绝层数漂移、残缺和重复 ID',()=>{
  const layers=[{kind:'copper',layerId:1},{kind:'dielectric'},{kind:'copper',layerId:2}];
  const d={scope:'new',evidence:'双层样例'};
  assert.equal(decideStack(d,{layers}).counts.physical,2);
  assert.equal(decideStack(d,{layers}).status,'INCOMPLETE');
  assert.equal(decideStack(d,{layers}).measured,null);
  assert.equal(decideStack(d,{layers:[...layers,{kind:'copper',layerId:15},{kind:'copper',layerId:16}]}).status,'BLOCKED');
  assert.equal(decideStack(d,null).status,'INCOMPLETE');
  assert.equal(decideStack(d,{layers:[...layers,layers[0]]}).status,'INCOMPLETE');
});
import { fingerprint, selectMemory } from '../tools/memory.mjs';
import { search, nearby, trace } from '../tools/knowledge.mjs';

const load=f=>JSON.parse(readFileSync(new URL('../'+f,import.meta.url),'utf8'));
const drc={state:'passed',groups:[],totalCount:0,failedItems:0};
const b={target:{kind:'pcb',projectId:'p',documentId:'d'},stack:{},rules:{},Polyline:[],
  Component:[{id:'x',Designator:'U1',X:10,Y:4,Pads:[{primitiveId:'1',net:'S'}]}],
  Pad:[{id:'x1',X:20,Y:4,Net:'S',PadNumber:'1',Layer:1}],Line:[],Arc:[],Via:[],Pour:[],Poured:[],
  rats:{items:[],total:0,hasMore:false},drc};
test('读取所有飞线页并拒绝重复明细、漏项及不可用的 DRC',async()=>{
  const rows=[{primitiveId:'a',net:'S'},{primitiveId:'b',net:'V'}];
  const page=({cursor})=>({items:[rows[cursor?1:0]],total:2,hasMore:!cursor,nextCursor:'n'});
  assert.deepEqual((await ratlines({getRatlines:page})).items,rows);
  await assert.rejects(ratlines({getRatlines:()=>page({})}),/重复/);
  await assert.rejects(ratlines({getRatlines:()=>page({cursor:'n'})}),/总数/);
  assert.throws(()=>drcSummary({...drc,failedItems:1}),/缺测/);
  assert.throws(()=>drcSummary({...drc,state:'checking'}),/缺测/);
  assert.throws(()=>drcSummary({...drc,totalCount:2}),/不符/);
  const result=drcSummary({...drc,state:'failed',totalCount:2,groups:[{name:'Connection Error',count:2}]});
  assert.equal(result.connection,2);
});
test('实际飞线独立阻断整板，局部模式只记录',()=>{
  const data={...drcSummary(drc),ratlines:1}, geom={pads:2,rightAngles:[],non45:0,stubs:[],widths:[]};
  assert.equal(assessPcb(data,geom).verdict,'FAIL');
  assert.equal(assessPcb(data,geom,{partial:true}).verdict,'PCB-PARTIAL-CHECK-PASS');
});
test('快照检查前后同一目标，CLI 读取代码可在模拟编辑器执行',async()=>{
  const calls=[];
  const eda={pcb_Document:{getRatlines:()=>b.rats},pcb_Layer:{getStackup:()=>({})},
    pcb_Drc:{getCurrentRuleConfiguration:()=>({}),checkDetailed:()=>drc}};
  for(const k of ['Component','Pad','Line','Via','Arc','Polyline','Pour','Poured']){
    eda['pcb_Primitive'+k]={getAll:()=>b[k].map(row=>new Proxy({},{get:(_,f)=>()=>row[f.slice(9)]}))};
  }
  const cli={session:{sessionId:'s'},requireDocument:async(kind,doc)=>{calls.push([kind,doc]);return b.target;},
    exec:code=>Function('eda','return (async()=>{'+code+'})()')(eda)};
  const data=await snapshot(cli);
  assert.deepEqual(calls,[['pcb',undefined],['pcb',b.target]]);
  assert.equal(data.Pad[0].Net,'S');
  await assert.rejects(snapshot({...cli,exec:()=>({...b,Pad:null})}),/缺测/);
});
test('局部快照按复合 ID 取真实焊盘，不猜位号',()=>{
  const r=focus(b,{ref:'U1'});
  assert.equal(r.pads[0].x,20);assert.equal(r.counts.ratlines,0);
  assert.throws(()=>focus(b,{net:'none'}));
});
test('进度恢复拒绝错误目标、过期布局和残余飞线',()=>{
  const state=advance(null,b,'confirm','已确认',['S']);
  assert.throws(()=>advance(state,{...b,target:{...b.target,documentId:'e'}},'status'));
  const changed={...b,Pad:[{...b.Pad[0],X:1}]};
  assert.equal(advance(state,changed,'status').stage,'stale');
  assert.throws(()=>advance(state,changed,'done','e','S'));
  assert.throws(()=>advance(state,{...b,rats:{items:[{net:'S'}],total:1,hasMore:false}},'done','e','S'));
  assert.throws(()=>advance(state,{...b,rats:{items:[],total:0,hasMore:true}},'done','e','S'));
  assert.equal(advance(state,b,'done','e','S').stage,'pour-review');
  assert.deepEqual(state.pending,['S']);
});
test('摆位排除碰撞和板外项，比较旋转后的关键焊盘',()=>{
  const input=load('examples/pcb-place.json'), r=place(input);
  assert.deepEqual(r.candidates[0].center,[260,150]);
  assert.equal(r.candidates[0].angle,0);
  assert.equal(r.reject.collision+r.reject.bounds+r.valid,16);
  assert.throws(()=>place({...input,locked:true}));
  assert.equal(place({...input,centers:[[180,110]]}).status,'BLOCKED');
});
test('换层路径保留精确终点、两侧换层点、直线及对角方向，单层不可穿障',()=>{
  const input=load('examples/pcb-route.json'),r=route(input);
  assert.equal(r.status,'PREVIEW');assert.equal(r.vias.length,2);
  assert.deepEqual(r.points[0],input.start);assert.deepEqual(r.points.at(-1),input.end);
  for(let i=1;i<r.points.length;i++){
    const a=r.points[i-1],b=r.points[i],x=Math.abs(a[0]-b[0]),y=Math.abs(a[1]-b[1]);
    if(a[2]!==b[2]) assert.equal(x+y,0);
    else assert.ok(x===0||y===0||Math.abs(x-y)<1e-7);
    for(const o of input.obstacles) if(a[2]===o.layer||b[2]===o.layer) assert.ok(!crosses(a,b,o.box));
  }
  assert.equal(route({...input,layers:[1]}).status,'BLOCKED');
  assert.equal(route({...input,maxStates:1}).status,'BLOCKED');
  assert.equal(crosses([0,0],[20,20],[7,7,8,8]),true);
});
test('离线复核定位重复段、重合、闭环、未填充和单层接线孔，不修改输入',()=>{
  const lines=[[0,0,20,0],[20,0,0,0],[5,0,10,0],[20,0,20,20],[20,20,0,0]].map(
    ([StartX,StartY,EndX,EndY],id)=>({id,StartX,StartY,EndX,EndY,Net:'S',Layer:1,LineWidth:4}));
  const board={...b,Line:lines,Via:[{Net:'S',X:0,Y:0}],Pour:[{id:'P',Layer:1,Net:'S'}]};
  const original=structuredClone(board);
  const {issues}=audit(board);
  for(const k of ['duplicate','overlap','cycle','viaReview','unfilled'])assert.equal(issues[k].count,1,k);
  assert.deepEqual(board,original);
  assert.equal(audit({...board,drc:null}).verdict,'incomplete');
});
test('经验去重，未核与失效条目不参与普通查询',()=>{
  const row=load('.dsh/memory/entries.json').find(e=>e.id==='ROUTE-001');
  assert.equal(fingerprint(row),fingerprint({...row,action:' '+row.action}));
  const rows=[row,...['pending','deprecated'].map(evidence=>({...row,evidence}))];
  assert.deepEqual(selectMemory(rows,{stage:'routing',tags:'重线'}),[row]);
  assert.equal(selectMemory(rows,{pending:true})[0].evidence,'pending');
});
test('没有布线的板不能作为布线参考，保留相同记录的不同来源',()=>{
  const card={id:'A',family:'PMIC',title:'B',chips:[],sheets:[],topics:['pmic'],stats:{routedNets:1},cautions:[],content:'hash'};
  const db={boards:[card,{...card,id:'C'},{...card,id:'D',stats:{routedNets:0},content:'other'}],documents:[]};
  const r=search(db,'PMIC',{routed:true});
  assert.equal(r.matches,1);assert.equal(r.boards[0].aliases[0][0],'C');
  const board={components:[{ref:'C1',x:3,y:4,pins:[['1','S']]},{ref:'U1',x:0,y:0,pins:[['2','S']]}],
    nets:['S'],paths:[['S',1,0,0,3,4,5,0],['S',1,0,0,3,4,5,90]],vias:[],pours:[]};
  assert.equal(nearby(board,'U1').neighbors[0].distance,5);
  assert.equal(trace(board,'S').layers[1].straightMil,5);
  assert.equal(trace(board,'S').pinCount,2);
});
