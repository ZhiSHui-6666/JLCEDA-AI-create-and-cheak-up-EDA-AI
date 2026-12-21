import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {displayAudit,sheetDisplay} from '../lib/sch-display.mjs';
import {capture} from '../lib/sch-capture.mjs';
import {checkPage} from '../tools/sch-page.mjs';
import {checkRoutingCall} from '../lib/mcp-http.mjs';
import {pageCode,copperCode} from '../lib/controlled.mjs';
import {decideStack} from '../lib/pcb-stack.mjs';
import {drcReport} from '../lib/pcb-checks.mjs';
import {layoutReview} from '../lib/pcb-layout-review.mjs';
import {startSurvey,runBranch,copperItems,compilePreview,routeEvidence} from '../lib/pcb-session.mjs';
import {READ_GEOMETRY} from '../tools/route-nets.mjs';
import {audit} from '../tools/pcb-work.mjs';
import {verifyBatch,precheck,applyBranch} from '../tools/pcb-commit.mjs';
import {checkParts} from '../tools/pcb-preflight.mjs';
import {searchStats} from '../lib/pcb-strategy.mjs';
const example=name=>JSON.parse(readFileSync(new URL('../examples/'+name+'.json',import.meta.url)));
const b=example('pcb-local'),s=example('pcb-local-stack'),p=example('pcb-branch');
const labels=(...texts)=>texts.map((text,i)=>({text,box:[-20,20*i,20,20*i+14]}));

test('冻结值还要与可见标称值一致，区分大小写、电容位号和空标注',()=>{
  const pass=(ref,value,...texts)=>displayAudit([{ref,labels:labels(...texts)}],{[ref]:{properties:{Value:value}}});
  for(const [k,v,t] of [['RT1','10kΩ','10K'],['CB1','100nF','0.1μF'],['L1','4.7uH','4.7µH'],['Y1','8MHz','8000kHz']]){
    assert.equal(pass(k,v,k,t).issues.length,0);
    assert.ok(pass(k,v,k).issues.length);
    assert.ok(pass(k,v,t).issues.length);
  }
  assert.ok(pass('D01','4.7uF','D01','4.7uF').issues.length);
  assert.ok(pass('R1','1MΩ','R1','1mΩ').issues.length);
  assert.ok(pass('C1','1uF','C1','={Value}').issues.length);
  const record={U1:{manufacturerId:'MODEL-123'}};
  const sheet={parts:[{ref:'U1',id:'u',at:[70,40],labels:labels('U1')}],texts:[{x:10,y:80,text:'MODEL-123'}]};
  const plan={blocks:[{name:'MODEL-123',box:[0,0,100,100],parts:[{ref:'U1'}]}]};
  assert.equal(sheetDisplay(sheet,record,plan).issues.length,0);
  sheet.texts[0].x=110;assert.equal(sheetDisplay(sheet,record,plan).issues.length,1);
  assert.deepEqual(checkParts({J1:{uuid:'u',libraryUuid:'lib',footprintUuid:'f',supplierId:null,reason:'自制'}}).missing,[]);
});
test('源返回整封装时按活动子单元唯一脚位收窄，缺测不得默选',async()=>{
  const make=row=>Object.fromEntries(Object.entries(row).map(([k,v])=>['getState_'+k,()=>v]));
  const part={...make({ComponentType:'part',Designator:'U1',PrimitiveId:'x',SubPartName:'model.2',
    X:100,Y:110,Rotation:0,Mirror:false,Name:'={Manufacturer Part}',ManufacturerId:'MODEL',SupplierId:'n',
    Component:{},Footprint:{},Supplier:'s',OtherProperty:{}}),getAllPins:()=>[{pinNumber:'A2',x:80,y:110}]};
  const g=(n,x,w)=>({pinNumber:n,x,y:110,side:'left',bodyBBox:{minX:100-w,maxX:100+w,minY:100,maxY:120}});
  const pins=[g('A2',80,15),g('B2',50,45)],empty={getAll:()=>[]};
  const eda={dmt_Schematic:{getCurrentSchematicPageInfo:()=>({uuid:'p',titleBlockData:{Width:{value:500},Height:{value:400}}})},
    sch_PrimitiveComponent:{getAll:()=>[part]},sch_SourcePin:{getGeometry:()=>({ok:true,value:pins})},
    sch_PrimitiveAttribute:{getAll:()=>[make({KeyVisible:false,ValueVisible:true,Value:'={Manufacturer Part}',Key:'Name',
      ParentPrimitiveId:'x',X:100,Y:145,AlignMode:5,Rotation:0,FontSize:10})]},
    sch_PrimitiveWire:empty,sch_PrimitiveRectangle:empty,sch_PrimitivePolygon:empty,sch_PrimitiveText:empty};
  const cli={requireDocument:async()=>({documentId:'p'}),waitConsistent:async()=>{},session:{},
    exec:(code,t,args)=>new Function('eda','__CLI__','return (async()=>{'+code+'})()')(eda,{args})};
  const sheet=await capture(cli);
  assert.equal(sheet.parts[0].pins.length,1);assert.deepEqual(sheet.parts[0].body,[-15,-10,15,10]);
  assert.equal(sheet.parts[0].labels[0].text,'MODEL');
  eda.dmt_Schematic.getAllSchematicPagesInfo=()=>[{uuid:'p'}];
  const geo=await cli.exec(READ_GEOMETRY,0,{documentId:'p'});
  assert.equal(geo.annotations[0].text,'MODEL');
  assert.equal(geo.parts[0].pins.length,1);assert.equal(geo.parts[0].bb.x1,85);
  pins.push(g('A2',80,25));await assert.rejects(capture(cli),/唯一配准/);
});
test('阻止删除重建、批量清图和裸写层号，允许查询与受控调用',()=>{
  for(const code of ["for(const p of list)eda.sch_SourcePrimitiveComponent.updateAttribute({primitiveId:p.id,key:'Name',valueVisible:false})",
    'eda.dmt_Schematic.deleteSchematicPage(id);eda.dmt_Schematic.createSchematicPage(s)',
    'eda.dmt_SourceSchematic["removePage"](opts)','eda.sch_SourcePrimitiveComponent.remove(a)',
    'eda.sch_PrimitiveWire?.delete(ids)','eda.pcb_PrimitiveLine.create(net,1,x,y,u,v,w)',
    'eda.pcb_PrimitiveVia.create(net,x,y,h,d)','eda.dmt_Schematic.createSchematicPage(id)'])
    assert.throws(()=>checkRoutingCall(code),/禁止/);
  for(const code of [pageCode,copperCode,'return eda.dmt_Schematic.getAllSchematicPagesInfo()'])checkRoutingCall(code);
});
test('同名页反复申请仍复用原 UUID，局部比较不容许替换页面或整组器件',async()=>{
  const target={projectId:'board',documentId:'p',kind:'schematic'},page={uuid:'p',name:'P4',parentSchematicUuid:'s'};
  const eda={dmt_Schematic:{getCurrentSchematicPageInfo:()=>page,getAllSchematicPagesInfo:()=>[page]},
    dmt_Project:{getCurrentProjectInfo:()=>({uuid:target.projectId})}};
  const call=new Function('eda','__CLI__','return (async()=>{'+pageCode+'})()');
  for(let i=0;i<4;i++)assert.deepEqual(await call(eda,{args:{...target,name:'P4',create:true}}),{status:'REUSE',id:'p'});
  await assert.rejects(call(eda,{args:{...target,name:'P4',uuid:'old',create:true}}),/已登记/);
  await assert.rejects(call(eda,{args:{...target,name:'P5',uuid:'lost',create:true}}),/已登记/);
  eda.dmt_Schematic.getAllSchematicPagesInfo=()=>[];
  await assert.rejects(call(eda,{args:{...target,name:'P4',create:true}}),/页清单/);
  const before={target,parts:['C1','C2'].map(ref=>({ref,id:ref,at:[50,50],pins:[]})),
    wires:[],lines:[],rects:[],flags:[],texts:[],unowned:[],missing:[],width:100,height:100};
  const after=structuredClone(before);
  assert.equal(checkPage(before,after).status,'NO-CHANGE');
  after.parts[0].at[0]=40;
  assert.equal(checkPage(before,after,{only:['C1']}).status,'SCOPE-ONLY');
  for(const fn of [a=>a.target.documentId='new',a=>a.parts[1].at[1]=11,a=>a.parts.pop(),a=>a.parts[0].id='new'])
    {const c=structuredClone(after);fn(c);assert.equal(checkPage(before,c,{only:['C1']}).status,'BLOCKED')}
});
test('多层时不继承外层地铜，铜层数量正确仍核顺序、介质、总厚度与铜厚',()=>{
  assert.equal(decideStack(s,b,{partial:true}).status,'OK');
  const r=decideStack({...s,returnPath:undefined},b,{partial:true});
  assert.ok(r.missing.some(x=>x.includes('returnPath')));assert.ok(!r.warnings.some(x=>x.includes('覆铜')));
  for(const change of [x=>x.totalThickness=1.881,x=>x.layers[2].thickness=.035,
    x=>x.layers[1].thickness=1.5,x=>[x.layers[2],x.layers[4]]=[x.layers[4],x.layers[2]]]){
    const c=structuredClone(b);change(c.stack);assert.equal(decideStack(s,c,{partial:true}).status,'BLOCKED');
  }
  assert.ok(decideStack({...s,physicalSpec:null},b,{partial:true}).missing.length);
});
test('仅有已验证的同版 survey 才允许有账本的分支，复用与真实试算分开',async()=>{
  const st={version:1,branches:{}};
  assert.throws(()=>runBranch(st,b,s,p),/survey/);
  const plan=startSurvey(st,b,s);
  assert.deepEqual(plan.layers,[1,16,2]);
  const result=runBranch(st,b,s,p);
  assert.equal(result.event,'SEARCH');
  const items=compilePreview(st,b,s,result);
  assert.ok(items.some(x=>x.layer===16));assert.equal(items.filter(x=>x.kind==='via').length,2);
  assert.equal(runBranch(st,b,s,p).event,'CACHE');assert.equal(st.last.attempts,0);
  assert.equal(searchStats(st).searches,1);
  assert.match(routeEvidence(st,b,s),/装配/);
  assert.notEqual((await precheck(b,s,st,result)).status,'PRECHECK-ONLY');
  assert.throws(()=>compilePreview(st,b,s,{...result,width:42}),/改写/);
  assert.throws(()=>runBranch(st,{...b,Line:[]},s,p),/survey/);
});
test('直角、异常斜段、伪换层和写错层逐项阻止',()=>{
  for(const points of [[[0,0,1],[0,2,1],[5,2,1]],[[0,0,1],[1,4,1]],[[0,0,1],[1,0,2]],[[0,0,15],[1,0,15]]])
    assert.throws(()=>copperItems({net:'A',width:6,points},[1,2]));
  const items=copperItems({net:'A',width:6,points:[[0,0,16],[10,0,16]]},[16]);
  const line={id:'new',Net:'A',StartX:0,StartY:0,EndX:10,EndY:0,LineWidth:6,Layer:16};
  const after={...b,Line:[...b.Line,line]};
  verifyBatch(b,after,s,items,['new'],'A');
  line.Layer=1;assert.throws(()=>verifyBatch(b,after,s,items,['new'],'A'),/不一致/);
});
test('逐脚比较朝向和自举距离，未记录真实依据不得通过',()=>{
  const Component=['U1','U2','CB1'].map((Designator,i)=>({id:Designator,Designator,X:100*i,Y:10,Pads:[{primitiveId:'a'},{primitiveId:'b'}]}));
  const Pad=['DQ0','DQ1','DQ0','DQ1','BT10','BT10'].map((Net,i)=>({id:['U1a','U1b','U2a','U2b','CB1a','U1c'][i],
    Net,X:[-20,-18,100,100,45,0][i],Y:10,PadNumber:String(i+1)}));
  Component[0].Pads.push({primitiveId:'c'});
  const r=layoutReview({Component,Pad},{});
  assert.ok(r.orientation.some(x=>x.meanMm<r.orientation[0].meanMm));assert.equal(r.critical.length,1);
  assert.ok(r.missing.length);
});
test('连接分组须与明细对象和飞线网名同时吻合，平面间距按通孔归并保留原数',()=>{
  const raw={...b.drc,totalCount:2,violations:b.Pad.map(v=>({errorType:'No Connection',obj1:v.id}))};
  assert.equal(drcReport(raw,undefined,b).grouping,'net');
  raw.violations[1].obj1='other';assert.ok(drcReport(raw,undefined,b).missing.length);
  raw.violations=Array.from({length:2},()=>({errorType:'Safe Spacing',obj1Type:'Plane Zone',obj2:'pad',layerIds:[15]}));
  const r=drcReport(raw,undefined,b);
  assert.equal(r.clearance,2);assert.equal(r.planeSpacing.sites.length,1);assert.ok(r.missing.length);
});

test('多层板叠层材料缺测时离线检查仍能报告几何问题',async()=>{
  const snapshot=structuredClone(b);
  const line={Net:'SIG',Layer:16,LineWidth:6};
  snapshot.Line.push({...line,id:'x1',StartX:10,StartY:10,EndX:40,EndY:10},
    {...line,id:'x2',StartX:40,StartY:10,EndX:40,EndY:50});
  const report=await audit(snapshot,{...s,physicalSpec:null});
  assert.equal(report.status,'BLOCKED');
  assert.ok(report.geometry.byLayer[16]>=1);
  assert.ok(report.missing.some(x=>x.includes('physicalSpec')));
  assert.deepEqual(report.layers,[]);
});
test('单分支模拟提交保留内层、孔径，逐批回读，保存后复查',async()=>{
  const before={...structuredClone(b),sessionId:'mock',Component:[{id:'test'}]};
  const board=structuredClone(before),batches=[],target=b.target;
  let id=0,reads=0,saves=0;
  const make=(kind,props)=>{
    const key='mock'+(++id);
    board[kind].push({...props,id:key});
    return {getState_PrimitiveId:()=>key};
  };
  const eda={dmt_SelectControl:{getCurrentDocumentInfo:()=>({uuid:target.documentId})},
    dmt_Project:{getCurrentProjectInfo:()=>({uuid:target.projectId})},
    pcb_PrimitiveLine:{create:(Net,Layer,StartX,StartY,EndX,EndY,LineWidth)=>make('Line',{Net,Layer,StartX,StartY,EndX,EndY,LineWidth})},
    pcb_PrimitiveVia:{create:(Net,X,Y,HoleDiameter,Diameter)=>make('Via',{Net,X,Y,HoleDiameter,Diameter})}};
  const cli={session:{sessionId:'mock'},requireDocument:async()=>target,
    exec:async(code,t,args)=>{
      if(code===copperCode){
        batches.push(args.items.length);
        return new Function('eda','__CLI__','return (async()=>{'+code+'})()')(eda,{args});
      }
      if(code.includes('pcb_Document.save')){saves++;return true}
      reads++;return structuredClone(board);
    }};
  const candidate={net:'SIG',width:6,via:{hole:8,diameter:16},points:[
    [10,10,1],[20,10,1],[20,10,16],[30,10,16],[40,20,16],[50,20,16],[50,20,2],[60,20,2]]};
  const items=copperItems(candidate,[1,16,2]);
  const written=await applyBranch(cli,before,s,candidate,items);
  assert.deepEqual(batches,[1,5,1]);assert.equal(saves,1);assert.equal(reads,5);
  assert.equal(written.ids.length,7);
  assert.equal(written.after.Line.filter(l=>written.ids.includes(l.id)&&l.Layer===16).length,3);
});

test('预算耗尽后明确返回停止，顶层失败保留其余信号层的诊断',()=>{
  const state={version:1,branches:{}};
  startSurvey(state,b,s);
  const first=runBranch(state,b,s,{...p,maxStates:1});
  assert.equal(first.status,'BLOCKED');assert.ok(first.untriedLayers.includes(16));
  const second=runBranch(state,b,s,{...p,grids:[5],bounds:[0,0,300,130]});
  assert.equal(second.event,'BUDGET-STOP');assert.equal(second.stop,'replan');
  assert.equal(state.last.attempts,0);assert.equal(searchStats(state).searches,1);
});
