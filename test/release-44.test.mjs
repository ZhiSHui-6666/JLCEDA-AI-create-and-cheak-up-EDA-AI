import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {mkdirSync} from 'node:fs';
import {checkRoutingCall} from '../lib/mcp-http.mjs';
import {compareBoard,reconcileInitial} from '../lib/pcb-sync.mjs';
import {inspectLayers} from '../lib/pcb-layers.mjs';
import {currentGoal,registerGoal} from '../lib/stack-goal.mjs';
import {factsCode,stackCode,configureStack,checkStackCall} from '../lib/stack-control.mjs';
import {pageInventory,pageDelta,pageQueue,systemReview,pageLinks,sheetContent} from '../lib/design-audit.mjs';
import {stageAction} from '../lib/task.mjs';
import {comparePlacements} from '../lib/placement-review.mjs';
import {padGap} from '../lib/pcb-quality.mjs';
import {diagnosticDemand} from '../lib/pcb-strategy.mjs';
import {checkpoint} from '../tools/design.mjs';
const target={projectId:'project',sessionId:'session',documentId:'document',kind:'pcb',board:'test',schematicId:'sch'};
const recipe={preferred:4,alternatives:[6],instruction:'先四层，比较六层',
  fabricator:{source:'synthetic',layers:4,config:{width:4}}};
const order=[1,15,16,2];
const physicalSpec={evidence:'synthetic',totalMm:1.34,order,copperUm:[35,35,35,35],dielectricMm:[.4,.4,.4],
  toleranceMm:.001,foilToleranceUm:.01,dielectricToleranceMm:.001};
const stack={unit:'mm',totalThickness:1.34,layers:order.flatMap((layerId,i)=>
  [...(i?[{kind:'dielectric',thickness:.4}]:[]),{kind:'copper',layerId,thickness:.035}])};
const settings={scope:'new',layers:4,layerRoles:{15:'signal',16:'signal'},physicalStackingConfiguration:stack,physicalSpec,
  ruleConfiguration:{width:4},returnPath:{mode:'pour',net:'GND',layers:[1,2]}};
function fixture(t){
  mkdirSync('_artifacts',{recursive:true});
  const root=mkdtempSync(join('_artifacts','eda-layer-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const scope={name:'demo',target,review:{until:'placement'}};
  const store={status:()=>structuredClone(scope),check:p=>join(root,p)};
  const b={target,copperCount:2,stack:{layers:[1,2].map(layerId=>({kind:'copper',layerId}))},
    rules:{name:'Custom',config:{width:5}},Via:[],Line:[],Pour:[],Poured:[],Pad:[],Arc:[],Fill:[],Polyline:[]};
  const calls=[];
  const eda={pcb_Layer:{
    getStackup:()=>b.stack,getTheNumberOfCopperLayers:()=>b.copperCount,
    getAllLayers:()=> (b.copperCount===2?[1,2]:order).map(id=>({id,type:'SIGNAL',layerStatus:1})),
    setTheNumberOfCopperLayers:n=>{calls.push('editor');b.copperCount=n;return true},
    overwriteCurrentPhysicalStackingConfiguration:v=>{calls.push('physical');if(b.refuse)return false;b.stack=v;return true}
  },pcb_Drc:{getCurrentRuleConfiguration:()=>b.rules,overwriteCurrentRuleConfiguration:v=>{
    calls.push('rules');b.rules.config=v;return true}}};
  for(const k of ['Line','Via','Pour','Poured','Pad','Arc','Fill','Polyline'])eda['pcb_Primitive'+k]={getAll:()=>b[k]};
  const cli={session:target,requireDocument:async()=>target,exec:async(code,ms,args)=>{
    if(code===stackCode)checkStackCall({args},scope);
    else assert.equal(code,factsCode);
    return structuredClone(await Function('eda','__CLI__','return (async()=>{'+code+'})()')(eda,{args}));
  }};
  return {b,store,scope,cli,calls};
}
test('原始目标独立登记，删除指定层数和复制规则不能改变依据',async t=>{
  const {store,b,scope}=fixture(t);
  await registerGoal(store,recipe);
  await assert.rejects(registerGoal(store,{preferred:2,instruction:'默认'}));
  const goal=currentGoal(store);
  const r=inspectLayers(b,{layers:2,ruleLayers:2,ruleName:'Custom',ruleEvidence:'配置名'},{goal});
  assert.equal(r.counts.rules,null);assert.ok(r.issues.some(i=>i.includes('GOAL_DRIFT')));
  scope.target={...target,board:'other'};assert.throws(()=>currentGoal(store),/SCOPE/);
});
test('属性写入分别回读，重跑不重复设置，通用桥接不能直接修改层数',async t=>{
  const {store,cli,calls}=fixture(t);
  await registerGoal(store,recipe);
  assert.equal((await configureStack(cli,store,settings)).status,'PREVIEW');
  assert.deepEqual(calls,[]);
  const r=await configureStack(cli,store,settings,true);
  assert.equal(r.status,'OK',JSON.stringify(r));
  assert.equal((await configureStack(cli,store,settings,true)).status,'OK');
  assert.deepEqual(calls,['editor','physical','rules']);
  assert.throws(()=>checkRoutingCall('eda.pcb_Layer.setTheNumberOfCopperLayers(2)'));
  assert.throws(()=>checkStackCall({args:{}},store.status()));
});
test('物理接口未生效时保留目标，待客户端回读成功再前进',async t=>{
  const {store,cli,calls,b}=fixture(t);b.refuse=true;
  await registerGoal(store,recipe);
  for(let i=0;i<2;i++)assert.equal((await configureStack(cli,store,settings,true)).status,'RECOVER');
  assert.deepEqual(calls,['editor','physical']);
  b.stack=stack;
  assert.equal((await configureStack(cli,store,settings,true)).status,'OK');
  assert.deepEqual(calls,['editor','physical','rules']);
});
test('缺物理依据、既有铜和原理图停点均保留现场',async t=>{
  const {store,cli,calls,b,scope}=fixture(t);
  await registerGoal(store,recipe);
  assert.equal((await configureStack(cli,store,{...settings,physicalSpec:null},true)).status,'INCOMPLETE');
  b.Via=[{getState_PrimitiveId:()=>1}];
  assert.equal((await configureStack(cli,store,settings,true)).status,'PROTECTED');
  scope.review.until='schematic';await assert.rejects(configureStack(cli,store,settings,true),/REVIEW_BOUNDARY/);
  assert.deepEqual(calls,[]);
});
test('合并后的最小系统检查，单页网标不代替源，支持项目别名',()=>{
  const p={'U1.1':'CLK','U1.2':'RESET','X1.1':'CLK','TP1.1':'OTHER'};
  const profile={family:'zynq7000',aliases:{PS_CLK:'CLK',PS_POR_B:'RESET'}};
  assert.equal(systemReview(p,profile).issues.length,1);
  assert.equal(systemReview({...p,'R2.1':'RESET'},profile).issues.length,0);
  assert.equal(systemReview(p).status,'OK');
  assert.equal(pageLinks([p,{'R3.1':'CLK'}]).length,1);
});
test('框内偏空、局部替换、整页清线及中途停点',()=>{
  const r=sheetContent(null,{blocks:[{box:[0,0,100,100],parts:[{at:[20,50],body:[-8,-10,8,10]}]}]});
  assert.ok(r.pending.length);
  const multi={target,parts:[],flags:[],wires:[{id:'wire',net:'N',line:[0,0,0,5]},{id:'wire',net:'N',line:[0,5,5,5]}]};
  const g=pageInventory(multi);
  assert.equal(g.wires.length,1);
  assert.equal(pageDelta(g,pageInventory({...multi,wires:multi.wires.reverse()})).status,'OK');
  const inventory={...target,parts:[],wires:[['a','A'],['b','B']],flags:[['c'],['d']]};
  const next={...inventory,wires:[['b','B']]};
  assert.equal(pageDelta(inventory,next,['a']).status,'OK');
  assert.equal(pageDelta(inventory,next).status,'BLOCKED');
  assert.ok(pageDelta(inventory,{...inventory,wires:[]},['a','b']).issues.includes('PAGE_RESET wires'));
  assert.throws(()=>pageDelta(inventory,{...inventory,documentId:'foreign'}));
  const q=pageQueue(['a','b','c'],{a:'OK',b:'BLOCKED'},'b');
  const a=stageAction('schematic',{status:'BLOCKED',...q},{review:{until:'placement'}});
  assert.equal(a.canStop,false);assert.deepEqual(a.queue,['c']);
  assert.equal(stageAction('placement',{status:'OK',verified:true},{review:{until:'placement'}}).canStop,true);
});
test('封装内嵌孔与真实脚分开，真实缺脚、歧义和既有导线不放行',()=>{
  const c={Designator:'U7',id:'part',Footprint:'fp',X:1,Y:1,Layer:1,Rotation:0,PrimitiveLock:false,Pads:['1','2','v']};
  const board={Component:[c],Pad:[{id:'part1',PadNumber:1,Net:'GND'},{id:'part2',PadNumber:2,Net:'VCC'}],
    Via:[{id:'partv',Net:'GND'}],Line:[],Fill:[],Pour:[],Poured:[],Arc:[],Polyline:[{Layer:11}]};
  const match=b=>compareBoard({'U7.1':'GND','U7.2':'VCC'},b,{U7:{footprintUuid:'fp'}});
  assert.equal(match(board).status,'MATCH');assert.equal(match(board).embedded.length,1);
  assert.equal(match({...board,Via:[]}).status,'INCOMPLETE');
  assert.equal(match({...board,Via:[...board.Via,{id:'part2'}]}).status,'PROTECTED');
  assert.equal(match({...board,Pad:board.Pad.slice(1)}).status,'INCOMPLETE');
  const prior={pending:true,plan:{status:'INITIAL',blank:true},source:'same',result:{sent:true,accepted:true},same:true,preserved:true,
    keep:{parts:[],fixed:'00e149988c6d9b583355eaac4ee9f9a95b1794b4e5b889f19d75312769656cb3'}};
  assert.equal(reconcileInitial(prior,'same',match(board),board),true);
  assert.equal(reconcileInitial(prior,'same',match(board),{...board,Line:[{}]}),false);
  assert.equal(reconcileInitial(prior,'old',match(board),board),false);
});
test('异形散热焊盘仍参与孔距核验',()=>{
  const p={Pad:['POLYGON',[0,0,'L',20,0,20,10,0,10,0,0]],X:10,Y:5};
  assert.equal(padGap(p,{X:10,Y:5}),-5);assert.equal(padGap(p,{X:25,Y:5}),5);
  assert.equal(padGap({...p,Pad:['POLYGON',[1,2,'ARC']]},{X:1,Y:2}),null);
});
test('多候选比较按当版端接、字节组、锁定和跨工程校验',()=>{
  const b={target,unit:'mil',Component:[],Pad:[],rats:{hasMore:false,total:0,items:[]}};
  for(const [i,ref] of ['U1','U2','R1'].entries()){
    const c={id:ref,Designator:ref,X:i*200,Y:0,Rotation:0,Pads:[],PrimitiveLock:ref==='U1'};
    b.Component.push(c);
    for(let k=i===2?8:0;k<=8;k++){
      c.Pads.push({primitiveId:String(k)});
      b.Pad.push({id:ref+k,PadNumber:k,Net:k===8?'DDR_CK_P':'DDR_DQ'+k,X:c.X,Y:k*8});
    }
  }
  const v=structuredClone(b);v.Pad.at(-1).X+=100;
  const r=comparePlacements([b,v],{layoutReview:{source:'U1'}});
  assert.equal(r.reports[0].pairs[0].trials.length,4);
  assert.deepEqual(r.reports[0].uncovered,['R1']);assert.equal(r.changes[0].clocks[0].pct,50);
  assert.notEqual(r.reports[0].dimensionKey,r.reports[1].dimensionKey);
  assert.throws(()=>comparePlacements([b,{...v,target:{...target,projectId:'other'}}],{}));
  assert.throws(()=>checkpoint(b,{},null,{},{}),/SCOPE/);
});
test('叠层冲突仍可只读估算，结果没有提交权限',()=>{
  const b=JSON.parse(readFileSync(new URL('../examples/pcb-layer-conflict.json',import.meta.url)));
  b.Via=[];b.rats={total:0,hasMore:false,items:[]};
  const r=diagnosticDemand(b,{layers:2,scope:'new',evidence:'test'});
  assert.equal(r.status,'DIAGNOSTIC_ONLY');assert.equal(r.stack,'BLOCKED');
  assert.equal(r.permit,undefined);
});

import {checkWireDrawing} from '../lib/sch-wire-check.mjs';
import {trialLabels} from '../lib/label-repair.mjs';
test('无碰撞也要贴近自己的线，平行短线逐行复核，长网名从文字边缘测量',()=>{
  const wire=(net,y,x,ty)=>({id:net,net,line:[150,y,170,y],labels:[{text:net,x,y:ty,size:12,align:2}]});
  const sheet={width:900,height:600,lines:[],parts:[],texts:[],flags:[],wires:[wire('DQ0',300,550,420),wire('DQ1',310,173,300)]};
  const result=checkWireDrawing(sheet);
  assert.deepEqual(result.detached.map(x=>x.code),['LABEL_DETACHED','LABEL_WRONG_ROW']);
  sheet.wires=[wire('MEMORY_INPUT_CLOCK_N',300,173,300)];
  assert.equal(checkWireDrawing(sheet).detached.length,0);
});
test('同一器件密集端口仅按原 ID 同行错列，保持原字号和连接',()=>{
  const part={id:'a',ref:'U1',at:[300,300],labels:[],body:[-40,-40,40,40],
    pins:[{n:'A',side:'right',x:350,y:300},{n:'B',side:'right',x:350,y:310}]};
  const sheet={width:900,height:600,lines:[[40,40,800,40,800,540,40,540,40,40]],parts:[part],
    texts:[{text:'MEM',x:140,y:516,size:12}],flags:[],unowned:[],wires:part.pins.map(({n,y})=>({id:n,net:n,line:[350,y,370,y],
      labels:[{text:n,x:600,y:y*2-200,size:12,align:5}]}))};
  const plan={blocks:[{name:'MEM',box:[40,40,800,540],parts:[structuredClone(part)]}],keepouts:[],area:[0,0,900,600]};
  const r=trialLabels(sheet,plan);
  assert.equal(r.status,'PREVIEW_ONLY',JSON.stringify(r.rejected));
  assert.equal(r.proof.detached,0);
  assert.deepEqual(r.changes.map(c=>c.label.size),[12,12]);
  assert.equal(sheet.wires[0].labels[0].x,600);
});
