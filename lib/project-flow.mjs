import {existsSync,readFileSync,writeFileSync,renameSync,unlinkSync,mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';

// One journal per operation. Record uncertainty before dispatch, including a lost RPC reply.
export async function journal(store,path,run){
  const checked=()=>store.check(path,true);
  const file=checked();
  mkdirSync(dirname(file),{recursive:true});
  const lock=file+'.lock';
  writeFileSync(lock,String(process.pid),{flag:'wx'});
  try{
    const prior=existsSync(checked())?JSON.parse(readFileSync(checked(),'utf8').replace(/^\uFEFF/,'')):null;
    const save=data=>{
      const tmp=file+'.'+randomUUID()+'.tmp';
      writeFileSync(tmp,JSON.stringify(data,null,2)+'\n',{flag:'wx',mode:0o600});
      renameSync(tmp,checked());
    };
    return await run(prior,save);
  }finally{unlinkSync(lock)}
}

// Runs in the editor. No enumeration or lookup of unrelated projects.
async function bootstrap(eda,a){
  const P=eda.dmt_Project,B=eda.dmt_Board,S=eda.dmt_Schematic,E=eda.dmt_EditorControl;
  const active=()=>P.getCurrentProjectInfo();
  const doc=()=>eda.dmt_SelectControl.getCurrentDocumentInfo();
  const id=p=>p?.uuid||p?.projectUuid;
  const p=a.projectId;
  async function idle(){
    if(await active()||await doc())throw Error('CLIENT_BUSY 请使用空闲会话，不能覆盖已打开工程或丢弃未保存内容');
    if(P.getReadyState&&await P.getReadyState()!=='notLoaded')
      throw Error('CLIENT_BUSY 当前工程仍已加载，保留现场');
  }
  async function check(){
    if(!p||await P.waitForReady(p,30000)!==true)throw Error('PROJECT_PENDING 工程树尚未就绪');
    const current=await active();
    if(current&&id(current)!==p)throw Error('SCOPE-BLOCKED 活动工程变化');
  }
  if(a.step==='probe'){
    if(!P.createProject||!P.openProject||!P.getProjectInfo||!P.waitForReady||!B.createBoard||!B.getAllBoardsInfo||
       !S.getAllSchematicsInfo||!eda.dmt_Pcb?.getAllPcbsInfo||!S.getAllSchematicPagesInfo||
       !E.openDocument||!E.activateDocument||!E.waitForDocumentReady)throw Error('CLIENT_API 客户端缺少建板或就绪接口');
    await idle();return {idle:true};
  }
  if(a.step==='new'){
    await idle();
    return {projectId:await P.createProject(a.name,undefined,a.team||undefined,a.folder||undefined)};
  }
  if(a.step==='open'){
    if(id(await active())!==p){
      if(await P.waitForReady(p,500)!==true){
        await idle();
        const brief=await P.getProjectInfo(p);
        if(id(brief)!==p||brief.friendlyName&&brief.friendlyName!==a.name)
          throw Error('PROJECT_PENDING 创建回执与工程不符，保留 UUID');
        await idle();
        if(await P.openProject(p)!==true)throw Error('PROJECT_PENDING 等待指定新工程打开');
      }
    }
    await check();return {opened:true};
  }
  await check();
  const boards=await B.getAllBoardsInfo();
  if(!Array.isArray(boards))throw Error('BOARD_PENDING 工程树缺测');
  if(a.step==='board'){
    if(boards.length||await doc())throw Error('SCOPE-BLOCKED 工程已有 Board 或活动文档，不重复创建');
    for(const rows of [await S.getAllSchematicsInfo(),await eda.dmt_Pcb.getAllPcbsInfo()])
      if(!Array.isArray(rows)||rows.length)throw Error('工程并非空白或清单缺测');
    await check();
    return {board:await B.createBoard()};
  }
  const b=boards[0];
  if(boards.length!==1||!b?.schematic?.uuid||!b.name||a.board&&b.name!==a.board||
    [b,b.schematic,b.pcb].some(o=>o?.parentProjectUuid&&o.parentProjectUuid!==p))
    throw Error('BOARD_PENDING 核对新建 Board 和原理图归属，不重复创建');
  const schematicId=b.schematic.uuid;
  if(a.schematicId&&a.schematicId!==schematicId||a.pcbId&&a.pcbId!==b.pcb?.uuid)
    throw Error('SCOPE-BLOCKED 图册或 PCB 已经变化');
  const pages=(await S.getAllSchematicPagesInfo()).filter(x=>x.parentSchematicUuid===schematicId);
  if(pages.some(x=>!x.uuid||x.parentProjectUuid&&x.parentProjectUuid!==p))throw Error('图页归属异常');
  if(a.step==='inspect'){
    if(pages.length>1&&!a.page)throw Error('首页不唯一，保留已有页面');
    return {board:b.name,schematicId,pcbId:b.pcb?.uuid??null,page:pages[0]?.uuid??null};
  }
  if(a.step==='first'){
    if(!pages.length){
      await check();
      return {page:await S.createSchematicPage(schematicId)};
    }
    if(pages.length===1)return {page:pages[0].uuid};
  }
  if(a.step==='focus'&&pages.filter(x=>x.uuid===a.page).length===1){
    const d=await doc();
    if(d&&d.uuid!==a.page)throw Error('SCOPE-BLOCKED 活动页已改变，保留现场');
    await check();
    const tab=d?.uuid||await E.openDocument(a.page);
    if(!tab||!d&&await E.activateDocument(tab)!==true||await E.waitForDocumentReady(tab,40000)!==true||
       (await doc())?.uuid!==a.page)throw Error('FOCUS_PENDING 核对创建回执中的首页');
    await check();return {focused:true};
  }
  throw Error('SCOPE-BLOCKED 未核实首页或阶段');
}

// Only a live, one-use request from createProject() can enter before binding.
const tickets=new WeakMap();
export const projectCode='/* CLI EDA fixed new project transaction 4.3.1 */';
export function claimProject(input,scope){
  const permit=tickets.get(input.args);
  tickets.delete(input.args);
  if(!permit||permit.session!==input.session||!equal(permit.scope,scope)||!equal(permit.args,input.args))
    throw Error('SCOPE-BLOCKED 工程初始化请求无效或目标已改变');
  return {...input,code:'return await ('+bootstrap.toString()+')(eda,__CLI__.args);'};
}
export const validId=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,160}$/.test(s);
export async function createProject(cli,store,identityCode,options,config={}){
  const {name,team,folder,apply}=options;
  const session=cli.session.sessionId,scope=store.status();
  if(!validId(session)||typeof name!=='string'||!name.trim()||name.trim()!==name||name.length>96||
     /[\\/\x00-\x1f]/.test(name)||[team,folder].some(x=>x!==undefined&&!validId(x)))throw Error('核对新工程名称、会话或团队目录 ID');
  const request={name,team:team??null,folder:folder??null,session};
  const file='Projects/'+name+'/project-create.json';
  const invoke=(step,state={})=>{
    const args={...request,step,projectId:state.projectId,board:state.board,schematicId:state.schematicId,
      page:state.page,pcbId:state.pcbId};
    tickets.set(args,{scope,session,args:structuredClone(args)});
    return cli.exec(projectCode,110000,args);
  };
  const path=store.check(file,true);
  if(!apply)return {status:'PREVIEW',...request,hasReceipt:existsSync(path),next:'新建任务可加 --apply，重跑相同参数复用回执'};
  return journal(store,file,async(previous,save)=>{
    const s=previous??{request};
    if(!equal(s.request,request))throw Error('SCOPE-BLOCKED 目录已有其他工程回执，核对会话与目录');
    if(s.done)return {status:'REUSE',...s,active:scope?.target?.projectId===s.projectId,next:'核对 status 和 identify，保留原页及已有绑定'};
    if(config.projectPath||config.documentId||config.projectId)
      throw Error('CONFIG_TARGET 新建工程不能覆盖本机固定的工程或文档');
    if(scope?.target&&scope.name===name&&scope.target.projectId!==s.projectId)
      throw Error('SCOPE-BLOCKED 该输出目录已绑定其他工程');
    if(!previous){
      const {readdirSync}=await import('node:fs');
      if(readdirSync(dirname(path)).some(x=>x!=='project-create.json.lock'))throw Error('新工程请使用独立的空输出目录');
    }
    async function once(step,key){
      if(s.pending)throw Error('RECOVER 先核实 '+s.pending+' 的创建回执，禁止重发');
      s.pending=step;save(s);
      const r=await invoke(step,s);
      if(key==='board'?typeof r?.board!=='string'||!r.board.trim():!validId(r?.[key]))
        throw Error('RECOVER 创建结果未确认，保留回执');
      Object.assign(s,r);delete s.pending;save(s);
    }
    if(!s.projectId){
      if(s.pending)throw Error('RECOVER 新工程 UUID 未确认，请核对客户端，勿再次新建');
      await invoke('probe');await once('new','projectId');
    }
    await invoke('open',s);
    if(!s.board&&!s.pending)await once('board','board');
    if(!s.schematicId||s.pending){
      const r=await invoke('inspect',s);
      if(!validId(r?.schematicId)||!r.board||s.pending==='first'&&!r.page)throw Error('RECOVER 核实工程树，不重复创建');
      Object.assign(s,r);delete s.pending;save(s);
    }
    if(!s.page)await once('first','page');
    await invoke('focus',s);
    const actual={...await cli.exec(identityCode),sessionId:session};
    if(actual.projectId!==s.projectId||actual.board!==s.board||actual.schematicId!==s.schematicId||
       actual.documentId!==s.page||actual.kind!=='schematic'||(actual.pcbId??null)!==s.pcbId)
      throw Error('SCOPE-BLOCKED 创建后身份不一致');
    if(!equal(scope,store.status()))throw Error('SCOPE-BLOCKED 创建期间绑定已改变');
    store.bind(actual,actual,undefined,{name,project:s.projectId,expectedScope:scope});
    s.done=true;save(s);
    return {status:'CREATED',...s,directory:'Projects/'+name,next:'已绑定首页，按需用 sch-page list 和 ensure 分页'};
  });
}
