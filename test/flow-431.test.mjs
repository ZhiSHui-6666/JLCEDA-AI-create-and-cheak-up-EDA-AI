import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createWorkspace} from '../lib/workspace.mjs';
import {createProject,projectCode} from '../lib/project-flow.mjs';
import {syncBoard,importCode} from '../lib/pcb-sync.mjs';
import {managePages} from '../lib/pages.mjs';
import {scopedInvoke,identityCode} from '../lib/live-scope.mjs';
import {checkRoutingCall} from '../lib/mcp-http.mjs';
import {focusBound,readLinkedPins} from '../tools/workspace.mjs';

function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'flow431-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const real=createWorkspace(dir),ws={...real,check:(path,write)=>real.check(join(realpathSync.native(dir),path),write)},name='Single-DDR';
  const st={proj:null,active:null,boards:[],pages:[],imports:[],written:0,created:0,boardCount:0,net:'VCC',events:[]};
  const page=()=>st.pages.find(x=>x.uuid===st.active);
  const pcb={Component:[],Pad:[],Line:[],Via:[],Arc:[],Polyline:[],Fill:[],Pour:[],Poured:[],String:[]};
  const item=value=>Object.fromEntries(Object.entries(value).map(([k,v])=>['getState_'+k,()=>v]));
  function addPage(id){
    const uuid='page'+(st.pages.length+1);
    st.pages.push({uuid,parentSchematicUuid:id,name:'P'+(st.pages.length+1)});return uuid;
  }
  function addPart(id,net){
    pcb.Component.push({PrimitiveId:id,Designator:id,Footprint:{uuid:'FP'},Pads:[{primitiveId:'a'}],X:100,Y:22,
      Rotation:0,Layer:1,PrimitiveLock:false,ManufacturerId:'part'});
    pcb.Pad.push({PrimitiveId:id+'a',PadNumber:'1',Net:net});
  }
  const eda={
    dmt_Project:{
      getCurrentProjectInfo:()=>st.proj?{uuid:st.proj}:undefined,getProjectInfo:id=>({uuid:id,friendlyName:name}),
      createProject:n=>{st.created++;assert.equal(n,name);if(st.lost)throw Error('lost');return 'project'},
      openProject:id=>{st.proj=id;return true},waitForReady:id=>!!st.proj&&(!id||id===st.proj)
    },
    dmt_SelectControl:{getCurrentDocumentInfo:()=>st.active?{uuid:st.active,documentType:st.active==='pcb'?1:2}:undefined},
    dmt_Board:{getAllBoardsInfo:()=>st.boards,createBoard:()=>{
      st.boardCount++;st.boards.push({name:'Board',schematic:{uuid:'sch'},pcb:{uuid:'pcb'},parentProjectUuid:'project'});
      if(!st.empty)addPage('sch');
      if(st.lostBoard)throw Error('lostBoard');
      return 'Board';
    }},
    dmt_Pcb:{getAllPcbsInfo:()=>[]},
    dmt_Schematic:{getCurrentSchematicPageInfo:page,getAllSchematicsInfo:()=>[],getAllSchematicPagesInfo:()=>st.pages,
      createSchematicPage:id=>{st.written++;const result=addPage(id);if(st.lostPage)throw Error('lostPage');return result},
      modifySchematicPageName:(id,n)=>{st.pages.find(p=>p.uuid===id).name=n;return true}},
    dmt_EditorControl:{openDocument:id=>'tab-'+id,activateDocument:id=>{st.active=id.slice(4);return true},
      waitForDocumentReady:()=>true},
    sch_Document:{waitForAllDocsConsistent:async()=>({ok:true})},
    sch_ManufactureData:{getNetlistFile:()=>({text:()=>JSON.stringify({components:{
      r1:{props:{Designator:'R1'},pinInfoMap:{1:{net:st.net}}},
      ...st.more&&{r2:{props:{Designator:'R2'},pinInfoMap:{1:{net:'GND'}}}}
    }})})},
    pcb_Document:{importChanges:(id,force)=>{
      assert.equal(id,'sch');assert.equal(st.active,'pcb');st.imports.push({id,force});
      if(st.cancel)return false;
      if(!pcb.Component.length)addPart('R1',st.net);
      if(st.more)addPart('R2','GND');
      if(!st.fake)pcb.Pad[0].Net=st.net;
      if(st.move)pcb.Component[0].X=320;
      if(st.timeout)throw Error('timeout');
      return true;
    }}
  };
  for(const key in pcb)eda['pcb_Primitive'+key]={getAll:()=>pcb[key].map(item)};
  const cli={session:{sessionId:'session'},waitConsistent:async()=>true,requireDocument:async(kind,expected)=>{
    const target=await cli.exec(identityCode);assert.equal(target.kind,kind);assert.equal(target.projectId,expected.projectId);
    assert.equal(target.documentId,expected.documentId);return target;
  },exec:async(code,timeout,args)=>{
    checkRoutingCall(code);
    const r=scopedInvoke({session:'session',code,args},ws.status());
    if(code===importCode&&st.drift)pcb.String.push({PrimitiveId:'drift'});
    return new Function('eda','EDMT_EditorDocumentType','__CLI__','return (async()=>{'+r.code+'})()')(
      eda,{PCB:1,SCHEMATIC_PAGE:2},{args:JSON.parse(JSON.stringify(r.args??{}))});
  }};
  const start=(opts={},config={})=>createProject(cli,ws,identityCode,{name,apply:true,...opts},config);
  async function use(){
    const actual=ws.status().target;
    ws.fromSchematic(actual);ws.rememberPcb(actual,'pcb');
    await focusBound(cli,ws,'use-pcb');
  }
  const pages=(mode,opts={})=>managePages(cli,ws,focusBound,mode,opts);
  const sync=(opts={})=>syncBoard(cli,ws,readLinkedPins,{apply:true,forceSupported:true,
    parts:{R1:{footprintUuid:'FP',manufacturerId:'part'},...st.more&&{R2:{footprintUuid:'FP'}}},...opts});
  return {ws,cli,eda,st,pcb,start,use,pages,sync,addPart};
}
test('新建项目自动初始化 Board，绑定系统首页，重复运行只复用',async t=>{
  const {start,st,ws}=fixture(t);
  assert.equal((await start({apply:false})).status,'PREVIEW');assert.equal(st.created,0);
  assert.equal((await start()).status,'CREATED');
  assert.equal(ws.status().target.documentId,'page1');
  assert.equal((await start()).status,'REUSE');
  assert.deepEqual([st.created,st.boardCount,st.written],[1,1,0]);
});
test('缺首页仅补一页，创建 Board 回执遗失先查现场',async t=>{
  const {st,start}=fixture(t);
  st.empty=true;st.lostBoard=true;await assert.rejects(start(),/lostBoard/);
  assert.equal((await start()).page,'page1');assert.equal(st.written,1);assert.equal(st.boardCount,1);
});
test('未保存工程、固定配置及伪造初始化命令受保护',async t=>{
  const {st,start,cli}=fixture(t);
  st.proj='other';await assert.rejects(start(),/CLIENT_BUSY/);
  st.proj=null;await assert.rejects(start({},{projectId:'abc'}),/CONFIG_TARGET/);
  await assert.rejects(cli.exec(projectCode,100,{step:'new'}),/SCOPE-BLOCKED/);
  for(const name of ['openProject','createProject','createBoard','createSchematic','deleteProject'])
    assert.throws(()=>checkRoutingCall('eda.dmt_Project.'+name+'()'));
  assert.equal(st.created,0);assert.equal(st.boardCount,0);
});
test('工程创建丢失回复不重发，换目标时不可套用回执',async t=>{
  const {st,start}=fixture(t);
  st.lost=true;await assert.rejects(start(),/lost/);await assert.rejects(start(),/RECOVER/);
  await assert.rejects(start({team:'team2'}),/SCOPE-BLOCKED/);assert.equal(st.created,1);
});
test('批量建页、清单、同名复用、改名和切页，旧页不能被重建',async t=>{
  const {start,st,pages}=fixture(t);await start();
  const q={names:'P1,DDR,电源',create:true};
  assert.equal((await pages('batch',q)).status,'READY');await pages('batch',q);
  assert.equal((await pages('list')).pages.length,3);assert.equal(st.written,2);
  const r=await pages('rename',{name:'DDR3',uuid:'page2'});
  assert.equal(r.active,'page2');assert.equal(r.id,'page2');
  await assert.rejects(pages('ensure',{name:'DDR',create:true}),/旧名/);
  await assert.rejects(pages('rename',{uuid:'page2',name:'P1'}),/冲突/);
  await assert.rejects(pages('batch',{names:'x,X',create:true}),/重复/);
  st.pages.pop();await assert.rejects(pages('ensure',{name:'电源',create:true}),/丢失/);
  assert.equal(st.written,2);
});
test('新增页丢回执后按清单核实，旧名不存在时不重试创建',async t=>{
  const {start,st,pages}=fixture(t);await start();
  st.lostPage=true;const v={name:'DDR',create:true};
  await assert.rejects(pages('ensure',v),/lostPage/);
  assert.equal((await pages('ensure',v)).status,'CHECK_NAME');
  await assert.rejects(pages('rename',{name:'DDR',uuid:'page1'}),/此前已存在/);
  assert.equal((await pages('rename',{name:'DDR',uuid:'page2'})).active,'page2');
  assert.equal(st.written,1);
});
test('整条流程，自动进入 PCB、清点、首次同步、逐脚回读、无变化跳过',async t=>{
  const {start,use,st,sync,pages}=fixture(t);await start();await use();
  await assert.rejects(pages('list'),/只读/);
  assert.equal((await sync({apply:false})).status,'INITIAL');assert.equal(st.imports.length,0);
  const r=await sync();assert.equal(r.status,'SYNCED');assert.equal(r.post.partsVerified,true);
  assert.equal(st.active,'pcb');assert.equal((await sync()).status,'MATCH');
  assert.deepEqual(st.imports,[{id:'sch',force:true}]);
});
test('已有板只允许普通增量导入，增加器件和未布线改网可继续',async t=>{
  const {start,use,st,sync,addPart}=fixture(t);await start();await use();
  addPart('R1','VCC');st.more=true;
  assert.equal((await sync({parts:null})).status,'NEED_PARTS');
  assert.equal((await sync()).status,'SYNCED');st.more=false;
  assert.equal((await sync()).status,'PROTECTED');assert.equal(st.imports[0].force,undefined);
  const g=fixture(t);await g.start();await g.use();g.addPart('R1','OTHER');
  assert.equal((await g.sync()).status,'SYNCED');assert.equal(g.st.imports[0].force,undefined);
});
test('无本轮回执或无 force 支持走普通路径，未绑定不导入',async t=>{
  const f=fixture(t);await assert.rejects(f.sync(),/from-schematic/);
  await f.start();await f.use();await f.sync({forceSupported:false});assert.equal(f.st.imports[0].force,undefined);
  const g=fixture(t);g.st.proj='project';g.st.active='page1';g.st.pages=[{uuid:'page1',parentSchematicUuid:'sch',name:'P1'}];
  g.st.boards=[{name:'Board',schematic:{uuid:'sch'},pcb:{uuid:'pcb'}}];
  const target={...await g.cli.exec(identityCode),sessionId:'session'};g.ws.bind(target,target);
  await g.use();await g.sync();assert.equal(g.st.imports[0].force,undefined);
});
test('保护锁定、既有走线、器件删除和封装变更，禁止裸导入',async t=>{
  const {start,use,st,sync,pcb,addPart,cli}=fixture(t);await start();await use();addPart('R1','OLD');
  pcb.Component[0].PrimitiveLock=true;assert.equal((await sync()).status,'PROTECTED');
  pcb.Component[0].PrimitiveLock=false;pcb.Line.push({PrimitiveId:'line',Net:'OLD'});
  assert.equal((await sync()).status,'PROTECTED');pcb.Line=[];
  assert.equal((await sync({parts:{R1:{footprintUuid:'new'}}})).status,'PROTECTED');
  assert.throws(()=>checkRoutingCall('eda.pcb_Document.importChanges()'),/pcb-sync/);
  await assert.rejects(cli.exec(importCode,100,{}),/SCOPE-BLOCKED/);
  assert.equal(st.imports.length,0);
});
test('提交前状态漂移不发送，跨板不能写，清点缺测不能假装空板',async t=>{
  const {start,use,st,sync,eda}=fixture(t);await start();await use();
  st.drift=true;assert.equal((await sync()).status,'REFRESH');st.drift=false;
  eda.pcb_PrimitivePad.getAll=()=>null;await assert.rejects(sync(),/清点缺测/);
  st.boards[0].pcb.uuid='different';await assert.rejects(sync(),/SCOPE-BLOCKED.*(归属|目标|图册变化)/);
  assert.equal(st.imports.length,0);
});
test('返回 true 仍须逐脚验证，已有器件位移必须核对',async t=>{
  for(const flag of ['fake','move','cancel']){
    const f=fixture(t);await f.start();await f.use();f.addPart('R1','OLD');f.st[flag]=true;
    assert.equal((await f.sync()).status,'RECOVER');
    assert.equal((await f.sync()).status,'RECOVER');assert.equal(f.st.imports.length,1);
  }
});
test('现场已写但超时，重跑只回读恢复，禁止重复导入',async t=>{
  const {start,use,st,sync}=fixture(t);await start();await use();st.timeout=true;
  await assert.rejects(sync(),/timeout/);assert.equal((await sync()).status,'RECOVERED');assert.equal(st.imports.length,1);
});

test('仅客户端返回取消且板面未变化时，独立核销，不随核销重发',async t=>{
  const {start,use,st,sync}=fixture(t);await start();await use();st.cancel=true;
  assert.equal((await sync()).status,'RECOVER');
  assert.equal((await sync({apply:false,ackCancel:true})).status,'CANCELLED');
  assert.equal(st.imports.length,1);
  st.cancel=false;assert.equal((await sync()).status,'SYNCED');
  assert.equal(st.imports[1].force,undefined);
});
test('加载中或目标未确认时不打开工程',async t=>{
  const {start,st,eda}=fixture(t);eda.dmt_Project.getReadyState=()=> 'loading';
  await assert.rejects(start(),/CLIENT_BUSY/);assert.equal(st.created,0);
});

test('立创料缺绑定时在同步写入前返回位号，允许有依据的指定料且保留待核',async t=>{
  const f=fixture(t);
  await f.start();await f.use();
  const R1={uuid:'dev',libraryUuid:'lib',footprintUuid:'FP',manufacturerId:'part',supplierId:'C42',supplier:'LCSC'};
  f.eda.lib_Device={search:()=>[R1]};
  const blocked=await f.sync({parts:{R1}});
  assert.equal(blocked.status,'MODEL_REVIEW');
  assert.equal(blocked.ask,false);
  assert.equal(blocked.recovery[0].action,'REPAIR_BINDING');
  assert.equal(blocked.review[0].ref,'R1');
  assert.equal(blocked.review[0].status,'NO_BINDING');
  assert.equal(f.st.imports.length,0);
  const fixed={...R1,modelPolicy:{mode:'specified',source:'BOM',reason:'locked'}};
  const ok=await f.sync({parts:{R1:fixed}});
  assert.equal(ok.status,'SYNCED');
  assert.equal(ok.modelPending[0].state,'KEEP_PENDING');
  f.pcb.Component[0].Model3D={libraryUuid:'lib'};
  const again=await f.sync({parts:{R1}});
  assert.equal(again.status,'MATCH');
  assert.equal(again.placed[0].status,'PLACED_NO_MODEL');
  assert.equal(f.st.imports.length,1);
});
test('立创库暂不可查只记待核，不把超时判成确认无模型',async t=>{
  const f=fixture(t);
  await f.start();await f.use();
  const R1={uuid:'dev',libraryUuid:'lib',footprintUuid:'FP',manufacturerId:'part',supplierId:'C42',supplier:'LCSC'};
  const ok=await f.sync({parts:{R1}});
  assert.equal(ok.status,'SYNCED');
  assert.equal(ok.modelPending[0].ref,'R1');
  assert.equal(ok.modelPending[0].status,'UNKNOWN');
});
