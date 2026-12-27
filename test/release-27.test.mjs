import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import {join,dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {checkRoutingCall,connectMcp} from '../lib/mcp-http.mjs';
import {createWorkspace} from '../lib/workspace.mjs';
import {identityCode,scopedInvoke,sheetNetlistCode} from '../lib/live-scope.mjs';
import {pageCode,copperCode} from '../lib/controlled.mjs';
import {READ_GEOMETRY} from '../tools/route-nets.mjs';

const pin={sessionId:'demo',projectId:'project-a',documentId:'pcb-uuid',kind:'pcb'};
const target={...pin,board:'Main',schematicId:'sch-uuid'};
const source='project-b';
const scope={name:'run',mode:'design',target,version:2};
const blocked=/SCOPE-BLOCKED/;
function fixture(t){
  const dir=fs.mkdtempSync(join(process.cwd(),'.scope-test-'));
  t.after(()=>{if(dirname(dir)===process.cwd()&&dir.startsWith(join(process.cwd(),'.scope-test-')))fs.rmSync(dir,{recursive:true,force:true})});
  const path=f=>join(dir,f);
  const put=(name,body='fixture')=>{
    const f=path(name);fs.mkdirSync(dirname(f),{recursive:true});fs.writeFileSync(f,body);
  };
  put('tools/github-files.json',JSON.stringify(['docs/guide.md','examples/config.json']));
  put('docs/guide.md');
  return {dir,path,put,w:createWorkspace(dir)};
}


test('离线资料、案例和已授权的项目参考无需绑定，输出不覆盖工具',t=>{
  const {w,path,put}=fixture(t);
  assert.equal(w.status(),null);
  for(const src of ['Projects/past/layout.json','用户提供/参考.json','.dsh/knowledge/local/index.json',
     '.dsh/memory/local/entries.json','examples/config.json','docs/guide.md']){
    put(src);
    assert.ok(w.check(path(src)));
  }
  assert.ok(w.check(path('myproject/result.svg'),true));
  assert.ok(w.check(path('Projects/run/v1.json'),true));
  for(const f of ['docs/guide.md','tools/knowledge.mjs','lib/eda.mjs','.dsh/memory/entries.json','AGENTS.md','PCB设计基础/test.json'])
    assert.throws(()=>w.check(path(f),true),blocked);
  for(const f of ['//host/share/docs/a.md','C:relative.json',path('Projects')+'/../run/a.json',
      'Projects/run/old.json:stream','Projects/run/NUL.json','Projects/run/x. /a.json',
      '.eda-scope.local.json','.git/config','.env','config.local.json'])
    assert.throws(()=>w.check(f.startsWith('Projects')||f.startsWith('.')||f.startsWith('config')?path(f):f),blocked);
  assert.equal(w.init({name:'past'}).name,'past');
  assert.equal(w.init({name:'past'}).name,'past');
  assert.equal(w.init({name:'另一项设计'}).name,'另一项设计');
  for(const name of ['..','bad/part','a:b','con','x.'])assert.throws(()=>w.init({name}),blocked);
});

test('已有文件和待创建路径均不能经软链接、联接点或硬链接逃逸',t=>{
  const {w,path,put}=fixture(t);
  w.init({name:'run'});
  put('past/raw.json');
  try{
    fs.symlinkSync(path('past'),path('Projects/run/link'),process.platform==='win32'?'junction':'dir');
    fs.linkSync(path('past/raw.json'),path('Projects/run/clone.json'));
  }catch(e){
    if(['EPERM','EACCES','ENOTSUP'].includes(e.code))return t.skip('当前文件系统不允许在测试目录创建链接');
    throw e;
  }
  for(const f of ['link/raw.json','link/future.json','clone.json']){
    for(const write of [false,true])assert.throws(()=>w.check(path('Projects/run/'+f),write),blocked);
  }
});

test('首次绑定自动选择项目目录，可以在同一仓库接续及切换工程',t=>{
  const {w,dir}=fixture(t);
  const state=w.bind(pin,target);
  assert.equal(state.name,'eda-'+target.projectId);
  assert.equal(state.target.board,target.board);
  assert.deepEqual(createWorkspace(dir).status(),state);
  const page={...pin,kind:'schematic',documentId:'page'};
  assert.throws(()=>w.bind(page,page,'wrong'),blocked);
  assert.equal(w.bind(page,page).target.documentId,'page');
  const other={...pin,projectId:'foreign'};
  assert.throws(()=>w.bind(other,other),blocked);
  assert.throws(()=>w.bind(other,pin),blocked);
  assert.equal(w.bind(other,other,null,{project:other.projectId}).name,'eda-foreign');
  assert.equal(w.bind(pin,target,null,{project:pin.projectId}).name,state.name);
});
test('旧版不再适用的目标不会被静默接管，用户无需删除记录',t=>{
  const {w,put}=fixture(t);
  put('.eda-scope.local.json',JSON.stringify({version:1,name:'old',mode:'legacy',target}));
  assert.equal(w.status(),null);
  assert.equal(w.bind(pin,target).target.board,'Main');
});
test('未连接 EDA 也可查模块和保存本机经验，显式选择数据集不受旧记录影响',t=>{
  const {dir,put}=fixture(t);
  for(const name of ['pcb-readback','pcb-checks','pcb-layers','pcb-physical','task','workspace','project-flow','part-model','pcb-sync','stack-control','stack-goal','design-audit','eda','mcp-http','controlled','live-scope','local-mcp']){
    const file='lib/'+name+'.mjs';
    put(file,fs.readFileSync(new URL('../'+file,import.meta.url)));
  }
  for(const file of ['tools/module-library.mjs','tools/knowledge.mjs','tools/memory.mjs'])
    put(file,fs.readFileSync(new URL('../'+file,import.meta.url)));
  put('.dsh/knowledge/topics.json','{}');
  put('.dsh/memory/entries.json','[]');
  put('.eda-scope.local.json',JSON.stringify({version:1,mode:'legacy',name:'former'}));
  const index=boards=>JSON.stringify({boards:[],summary:{boards}});
  const run=(tool,...args)=>{
    const r=spawnSync(process.execPath,['tools/'+tool+'.mjs',...args],{cwd:dir,encoding:'utf8'});
    assert.equal(r.status,0,r.stderr);
    return JSON.parse(r.stdout);
  };
  put('.dsh/knowledge/demo/index.json',index(1));
  assert.equal(run('knowledge','summary').synthetic,true);
  put('.dsh/knowledge/public/index.json',index(29));
  assert.equal(run('knowledge','summary').boards,29);
  put('.dsh/knowledge/local/index.json',index(50));
  assert.equal(run('knowledge','summary').boards,50);
  assert.equal(run('knowledge','summary','--public').boards,29);
  assert.equal(run('knowledge','summary','--demo').boards,1);
  put('note.json',JSON.stringify({stage:'routing',tags:['DDR3'],when:'扇出',action:'查出口',source:'本机测试'}));
  run('memory','add','note.json');
  assert.equal(run('memory','search','--stage','routing','--pending').length,1);
});
test('禁止通用接口删板、改挂和在客户端内读取磁盘',()=>{
  for(const code of ['eda.dmt_Project.openProject(x)','eda.dmt_Pcb.createPcb()',
    'eda.dmt_Board["createBoard"](a,b)','eda.dmt_EditorControl?.activateDocument(x)',
    'eda.dmt_Project.getAllProjectsUuid()','eda.dmt_Project.copyProject(a,b)',
    'eda.dmt_SourceProject.virtualOpenProject(x)','eda.dmt_Project.deleteProject(x)',
    'eda.dmt_Board.removeBoard(b)','eda.sys_FileSystem.readFile(x)','const api=eda.dmt_Project; api.openProject(x)'])
    assert.throws(()=>checkRoutingCall(code),blocked);
  for(const code of [identityCode,sheetNetlistCode,READ_GEOMETRY,pageCode,copperCode,
    'return await eda.dmt_Project.getCurrentProjectInfo()'])checkRoutingCall(code);
});
function editor(){
  const state={...target,pcbId:target.documentId,writes:0};
  const eda={
    dmt_Project:{getCurrentProjectInfo:()=>({uuid:state.projectId})},
    dmt_SelectControl:{getCurrentDocumentInfo:()=>({uuid:state.documentId,documentType:state.kind==='pcb'?3:1})},
    dmt_Board:{getAllBoardsInfo:()=>[{name:state.board,schematic:{uuid:state.schematicId},pcb:{uuid:state.pcbId}}]},
    dmt_Schematic:{getCurrentSchematicPageInfo:()=>({uuid:state.documentId,parentSchematicUuid:state.schematicId,name:'P1'}),
      getSchematicInfo:()=>({name:'Logic'})},
    pcb_Document:{save:()=>{state.writes++;return true}},
    sch_Document:{waitForAllDocsConsistent:()=>({ok:true})},
    sch_ManufactureData:{getNetlistFile:()=>({text:()=>JSON.stringify({components:[
      {props:{Designator:'R1'},pinInfoMap:{1:{net:'A'}}}]})})}
  };
  const run=async(code,args,policy=scope)=>{
    checkRoutingCall(code);
    const request=scopedInvoke({code,args,session:'demo'},policy);
    return new Function('eda','EDMT_EditorDocumentType','__CLI__','return (async()=>{'+request.code+'})()')(
      eda,{SCHEMATIC_PAGE:1,PCB:3},{args});
  };
  return {eda,state,run};
}

test('同会话切换工程、文档、类型或归属时，写入前即阻断',async()=>{
  const save='return await eda.pcb_Document.save()';
  const {run,state,eda}=editor();
  assert.equal(await run(save),true);assert.equal(state.writes,1);
  for(const k of ['projectId','documentId','board','schematicId','kind']){
    const old=state[k];state[k]='changed';
    await assert.rejects(run(save),blocked);state[k]=old;
  }
  await assert.rejects(run(save,{projectId:'foreign'}),blocked);
  await assert.rejects(run(pageCode),blocked);
  await assert.rejects(run('eda.sch_Document.save()'),blocked);
  assert.equal(state.writes,1);
  eda.pcb_Document.save=()=>{state.projectId=source;return true};
  await assert.rejects(run(save),blocked);
});
test('从已绑定 PCB 按关联读取原理图网表，核对所属 PCB，保留原绑定',async()=>{
  const {state,run}=editor();
  state.documentId='page-a';state.kind='schematic';
  const args={documentId:'page-a'};
  assert.equal((await run(sheetNetlistCode,args))['R1.1'],'A');
  await assert.rejects(run(sheetNetlistCode+' ',args),blocked);
  state.pcbId='elsewhere';
  await assert.rejects(run(sheetNetlistCode,args),blocked);
  const s={...scope,mode:'design',source:null,target:{...pin,documentId:'page-a',kind:'schematic'}};
  assert.equal(await run('return true',{pageName:'P1',schematicName:'Logic'},s),true);
  await assert.rejects(run('return true',{pageName:'P2',schematicName:'Logic'},s),blocked);
});
test('低层 MCP 未选择目标时只能查询身份或会话，审批文字无效',async()=>{
  const calls=[];
  const mcp=await connectMcp({token:'fixture',fetchImpl:async(url,opts)=>{
    const payload=JSON.parse(opts.body);
    if(payload.method==='initialize')return Response.json({jsonrpc:'2.0',id:payload.id,result:{protocolVersion:'2025-06-18'}});
    if(payload.method==='notifications/initialized')return new Response(null,{status:202});
    calls.push(payload.params.arguments.path);
    return Response.json({jsonrpc:'2.0',id:payload.id,result:{structuredContent:{ok:true,value:'metadata'}}});
  }});
  await mcp.command('invoke',{session:'demo',code:identityCode});
  await assert.rejects(mcp.command('invoke',{session:'demo',code:'eda.dmt_Board.createBoard()'}),blocked);
  await assert.rejects(mcp.command('project.open',{}),blocked);
  assert.throws(()=>scopedInvoke({session:'demo',code:'return true',approved:true},null),blocked);
  assert.throws(()=>scopedInvoke({session:'elsewhere',code:'return true'},scope),blocked);
  assert.deepEqual(calls,['invoke']);
});
test('模拟 MCP 验证首次绑定、正式写入和切换工程后的保护',async t=>{
  const {path,put}=fixture(t);
  for(const name of ['pcb-readback','pcb-checks','pcb-layers','pcb-physical','task','workspace','project-flow','part-model','pcb-sync','stack-control','stack-goal','design-audit','mcp-http','live-scope','controlled','local-mcp','eda']){
    const file='lib/'+name+'.mjs';
    put(file,fs.readFileSync(new URL('../'+file,import.meta.url)));
  }
  const load=name=>import(pathToFileURL(path('lib/'+name+'.mjs')).href);
  const {workspace:w}=await load('workspace');
  const {connectMcp:open}=await load('mcp-http');
  const {connect}=await load('eda');
  const {eda,state}=editor();
  const fetchImpl=async(url,options)=>{
    const {method,id,params}=JSON.parse(options.body);
    const reply=result=>Response.json({jsonrpc:'2.0',id,result});
    if(method==='initialize')return reply({protocolVersion:'2025-06-18'});
    if(method==='notifications/initialized')return new Response(null,{status:202});
    const {path:route,input}=params.arguments;
    if(route==='session.list')return reply({structuredContent:{ok:true,value:[{sessionId:'demo'}]}});
    assert.equal(route,'invoke');
    const code=new Function('eda','EDMT_EditorDocumentType','__CLI__','return (async()=>{'+input.code+'})()');
    return reply({structuredContent:{ok:true,value:await code(eda,{SCHEMATIC_PAGE:1,PCB:3},{args:input.args})}});
  };
  const cli=await connect({sessionId:'demo',mcp:await open({token:'fixture',fetchImpl})});
  const probe=async()=>({...await cli.exec(identityCode),sessionId:cli.session.sessionId});
  await assert.rejects(cli.exec('return await eda.pcb_Document.save()'),blocked);
  Object.assign(state,target);
  w.bind(pin,await probe());
  assert.equal((await cli.requireDocument('pcb')).documentId,pin.documentId);
  assert.equal(await cli.exec('return await eda.pcb_Document.save()'),true);
  state.projectId=source;
  await assert.rejects(cli.exec('return await eda.pcb_Document.save()'),blocked);
  assert.equal(state.writes,1);
});
