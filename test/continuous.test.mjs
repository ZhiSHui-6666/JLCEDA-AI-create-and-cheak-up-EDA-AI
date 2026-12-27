import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createWorkspace} from '../lib/workspace.mjs';
import {scopedInvoke,navigationCode,identityCode} from '../lib/live-scope.mjs';
import {checkRoutingCall} from '../lib/mcp-http.mjs';
import {focusBound,readLinkedPins} from '../tools/workspace.mjs';
import {routeAction,savedGate,placementChecks,componentAction} from '../lib/autonomy.mjs';

const types={PCB:1,SCHEMATIC_PAGE:2};
const sample=s=>JSON.parse(readFileSync(new URL('../examples/pcb-joint'+s+'.json',import.meta.url)));
function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'eda-tabs-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const store=createWorkspace(dir),events=[];
  const state={active:'p1',project:'project',ready:true};
  const pages=[{uuid:'p1',parentSchematicUuid:'sch'},{uuid:'p2',parentSchematicUuid:'sch'},{uuid:'q',parentSchematicUuid:'elsewhere'}];
  const boards=[{name:'Main',parentProjectUuid:'project',schematic:{uuid:'sch'},pcb:{uuid:'pcb'}}];
  const eda={
    dmt_Project:{getCurrentProjectInfo:async()=>({uuid:state.project})},
    dmt_SelectControl:{getCurrentDocumentInfo:async()=>({uuid:state.active,documentType:state.active==='pcb'?1:2})},
    dmt_Board:{getAllBoardsInfo:async()=>boards},
    dmt_Schematic:{getCurrentSchematicPageInfo:async()=>pages.find(p=>p.uuid===state.active),getAllSchematicPagesInfo:async()=>pages},
    dmt_EditorControl:{
      openDocument:async id=>{events.push('open '+id);return 'tab-'+id},
      activateDocument:async tab=>{events.push('activate '+tab);state.active=tab.slice(4);return true},
      waitForDocumentReady:async tab=>{events.push('ready '+tab);return state.ready}
    },
    sch_Document:{waitForAllDocsConsistent:async()=>({ok:true})},
    sch_ManufactureData:{getNetlistFile:async()=>({text:async()=>JSON.stringify({components:{a:{props:{Designator:'R1'},pinInfoMap:{1:{net:'N'}}}}})})}
  };
  const cli={session:{sessionId:'session'},async exec(code,timeout,args){
    checkRoutingCall(code);
    const r=scopedInvoke({session:'session',code,args},store.status());
    return new Function('eda','EDMT_EditorDocumentType','__CLI__','return (async()=>{'+r.code+'})()')(eda,types,{args:r.args});
  }};
  const first={sessionId:'session',projectId:'project',documentId:'p1',kind:'schematic',board:'Main',schematicId:'sch'};
  store.bind(first,first);
  return {store,cli,events,eda,state,first,pages,boards};
}
test('同图册自动切页、就绪回读、原页幂等，未经核实的任意切页仍被拦截',async t=>{
  const {cli,store,events}=fixture(t);
  const r=await focusBound(cli,store,'focus','p2');
  assert.equal(r.target.documentId,'p2');
  assert.deepEqual(events,['open p2','activate tab-p2','ready tab-p2']);
  await focusBound(cli,store,'focus','p2');
  assert.equal(events.filter(x=>x.startsWith('open')).length,1);
  assert.throws(()=>checkRoutingCall("return eda.dmt_EditorControl.openDocument('p2')"),/SCOPE/);
  assert.throws(()=>scopedInvoke({session:'other',code:navigationCode,args:{action:'sheet',documentId:'p1'}},store.status()),/SCOPE/);
});
test('跨图册、名称歧义、客户端未就绪、目标变化都不能更新绑定',async t=>{
  const {cli,store,state,events,pages,eda}=fixture(t);
  await assert.rejects(focusBound(cli,store,'focus','q'),/图册/);
  pages.push(pages[1]);
  await assert.rejects(focusBound(cli,store,'focus','p2'),/不唯一/);
  pages.pop();
  assert.equal(events.length,0);
  state.ready=false;
  await assert.rejects(focusBound(cli,store,'focus','p2'),/FOCUS_PENDING/);
  assert.equal(store.status().target.documentId,'p1');
  state.ready=true;state.active='p1';
  eda.dmt_EditorControl.waitForDocumentReady=async()=>{state.project='other';return true};
  await assert.rejects(focusBound(cli,store,'focus','p2'),/SCOPE/);
  assert.equal(store.status().target.documentId,'p1');
});
test('同工程建板仅允许进入关联 PCB，核网表后切回，不放开源图写入',async t=>{
  const {cli,store,state,first,eda}=fixture(t);
  store.fromSchematic(first);
  store.rememberPcb(first,'pcb');
  await assert.rejects(focusBound(cli,store,'focus','p2'),/只读/);
  assert.throws(()=>scopedInvoke({session:'session',code:navigationCode,args:{action:'use',documentId:'wrong'}},store.status()),/SCOPE/);
  const s=await focusBound(cli,store,'use-pcb');
  assert.equal(s.target.kind,'pcb');
  assert.equal(s.drawing.pcbId,'pcb');
  const pins=await readLinkedPins(cli,s,'p2');
  assert.equal(pins['R1.1'],'N');
  assert.equal(state.active,'pcb');
  eda.sch_ManufactureData.getNetlistFile=async()=>null;
  await assert.rejects(readLinkedPins(cli,s,'p1'),/网表/);
  assert.equal(state.active,'pcb');
  assert.deepEqual(store.status(),s);
});
test('等效件核验不逐件请示，规格改变、锁定和源图只读仍分开处理',()=>{
  const verified={inScope:true,uniqueMatch:true,spec:true,pins:true,polarity:true,pads:true,dimensions:true,assembly:true,nets:true};
  assert.equal(componentAction(verified).action,'REPAIR_SAMPLE');
  assert.equal(componentAction({...verified,pins:false}).action,'VERIFY_LOCAL');
  assert.equal(componentAction({...verified,locked:true}).action,'KEEP_ORIGINAL');
  assert.equal(componentAction({...verified,specChange:true}).action,'KEEP_ORIGINAL');
  assert.equal(componentAction({...verified,sourceReadOnly:true,needsSource:true}).action,'KEEP_SOURCE');
  assert.equal(componentAction({}).ask,false);
});
test('solve 入口实际执行叠层、装配、铜区和布线检查，缺测不冒充通过',()=>{
  const b=sample(''),s=sample('-stack');
  const gate=placementChecks(b,s,{ready:{status:'OK'}});
  assert.equal(gate.checks.stack,'OK');
  assert.notEqual(gate.status,'OK');
  assert.equal(routeAction({status:'READY-FOR-REVIEW'},gate).action,'FIX_CHECK');
  assert.equal(routeAction({status:'INCOMPLETE',ready:{independent:['S1']}}).action,'CONTINUE_INDEPENDENT');
  assert.equal(routeAction({status:'RECOVER'}).action,'READBACK');
  const state='_artifacts/demo/automatic-'+process.pid+'.route-state.json';
  const result=JSON.parse(execFileSync(process.execPath,['tools/route-engine.mjs','solve','examples/pcb-joint.json',
    '--stack','examples/pcb-joint-stack.json','--input','examples/pcb-joint-input.json','--state',state],{encoding:'utf8'}));
  assert.equal(result.status,'READY-FOR-REVIEW');
  assert.equal(result.gate.status,gate.status);
  assert.equal(result.followUp.ask,false);
  assert.deepEqual(Object.keys(result.gate.checks),['stack','placement','copper','routing']);
});
test('已保存后自动执行检查，失败保留写入事实和缺测，不能重复写入',async()=>{
  const target={projectId:'p',documentId:'d',kind:'schematic'};
  let calls=0;
  const a=await savedGate('schematic',async()=>{calls++;return {target,verdict:'FAIL',blockers:['G15']}},target);
  assert.equal(calls,1);
  assert.equal(a.status,'BLOCKED');assert.equal(a.saved,true);
  assert.equal((await savedGate('schematic',async()=>{throw Error('offline')},target)).status,'INCOMPLETE');
  assert.equal((await savedGate('schematic',async()=>({target,verdict:'SCHEMATIC-AUTO-PASS'}),target)).status,'OK');
  assert.equal((await savedGate('schematic',async()=>({target:{...target,documentId:'else'},verdict:'SCHEMATIC-AUTO-PASS'}),target)).status,'INCOMPLETE');
});

test('常规图页和板级操作通过桥接前置检查，危险动作仍受限',t=>{
  const {store,first}=fixture(t);
  const status=store.status();
  const pcb={...status,target:{...first,kind:'pcb',documentId:'pcb'}};
  function probe(code,scope=status){
    checkRoutingCall(code);
    return scopedInvoke({code,session:'session'},scope);
  }
  for(const method of [
    'dmt_Schematic.getSchematicPageInfo','dmt_EditorControl.waitForDocumentReady',
    'dmt_EditorControl.zoomTo','dmt_EditorControl.zoomToAllPrimitives','dmt_EditorControl.zoomToRegion',
    'dmt_EditorControl.zoomToSelectedPrimitives','sch_PrimitiveComponent.create','sch_PrimitiveComponent.modify',
    'sch_PrimitiveAttribute.modify','sch_PrimitiveWire.modify','sch_PrimitiveWire.create',
    'sch_SourcePin.getGeometry','sch_SourcePrimitiveWire.add','sch_Document.save',
    'sch_Document.waitForAllDocsConsistent','sch_Drc.check','sch_ManufactureData.getSvgFile',
    'sch_ManufactureData.getNetlistFile','sch_PrimitiveText.create','sch_PrimitiveRectangle.create',
    'pcb_PrimitiveComponent.create','pcb_PrimitiveComponent.modify','pcb_PrimitiveString.modify',
    'pcb_PrimitivePolyline.create','pcb_PrimitivePour.create','pcb_PrimitivePour.modify',
    'pcb_PrimitiveFill.create','pcb_Document.save',
    'pcb_PrimitivePad.getAll','pcb_PrimitiveVia.getAll','pcb_PrimitiveLine.getAll','pcb_Drc.check',
    'pcb_ManufactureData.getGerberFile','pcb_ManufactureData.getBomFile'
  ])assert.doesNotThrow(()=>probe('return await eda.'+method+'();',method.startsWith('pcb_')?pcb:status),method);
  for(const method of ['pcb_PrimitiveVia.create','pcb_PrimitiveLine.create','pcb_PrimitivePour.delete',
    'pcb_Document.autoRouting','pcb_Document.importChanges','dmt_Project.openProject','dmt_Schematic.deleteSchematicPage',
    'dmt_EditorControl.closeDocument','dmt_EditorControl.activateDocument','sys_FileSystem.saveFile'])
    assert.throws(()=>probe('return await eda.'+method+'();',pcb),undefined,method);
  assert.throws(()=>probe('return eda.pcb_Document.save();'),/跨文档/);
});

test('采集参数能够到达 capture 分支，离线测试在缺少输出路径处终止',()=>{
  for(const args of [['--partial'],['--layout','x.json','--intent','i.json','--parts','p.json']]){
    assert.throws(()=>execFileSync(process.execPath,['tools/sch-layout.mjs','capture',...args],
      {stdio:'pipe',encoding:'utf8'}),err=>/capture 需用 --out/.test(err.stderr));
  }
});

test('新建 PCB 清点允许零器件，已有板框或 API 缺测不能当作空板',async()=>{
  const {inventory}=await import('../tools/pcb-snapshot.mjs');
  const target={kind:'pcb',projectId:'project',documentId:'pcb'};
  const eda={};
  for(const k of ['Component','Pad','Line','Via','Arc','Polyline','Fill','Pour','Poured','String'])
    eda['pcb_Primitive'+k]={getAll:async()=>[]};
  const cli={requireDocument:async()=>target,session:{sessionId:'session'},
    exec:code=>new Function('eda','return (async()=>{'+code+'})()')(eda)};
  assert.equal((await inventory(cli)).status,'NO_LISTED_OBJECTS');
  eda.pcb_PrimitivePolyline.getAll=async()=>[{}];
  assert.equal((await inventory(cli)).status,'HAS_OBJECTS');
  delete eda.pcb_PrimitiveLine;
  assert.equal((await inventory(cli)).status,'INCOMPLETE');
});
