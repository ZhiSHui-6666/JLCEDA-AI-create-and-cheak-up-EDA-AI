// Serialized in the same editor invocation as the requested operation.
import {pageCode,copperCode} from './controlled.mjs';

async function identity(eda,withBoard=false){
  const project=await eda.dmt_Project.getCurrentProjectInfo();
  const doc=await eda.dmt_SelectControl.getCurrentDocumentInfo();
  if(!project||!doc)throw Error('缺少活动工程或文档。请在编辑器选择目标');
  const kind=doc.documentType===EDMT_EditorDocumentType.PCB?'pcb':
    doc.documentType===EDMT_EditorDocumentType.SCHEMATIC_PAGE?'schematic':null;
  if(!kind||!doc.uuid||!(project.uuid||project.projectUuid))throw Error('需活动 PCB 或原理图页');
  const info={projectId:project.uuid||project.projectUuid,documentId:doc.uuid,kind};
  if(withBoard&&eda.dmt_Board?.getAllBoardsInfo){
    const boards=await eda.dmt_Board.getAllBoardsInfo();
    if(kind==='schematic'){
      const page=await eda.dmt_Schematic.getCurrentSchematicPageInfo();
      if(page?.uuid!==doc.uuid)throw Error('SCOPE-BLOCKED 活动页变化');
      info.schematicId=page.parentSchematicUuid;
    }
    const matches=boards?.filter(b=>kind==='pcb'?b.pcb?.uuid===doc.uuid:b.schematic?.uuid===info.schematicId);
    if(matches?.some(b=>[b.parentProjectUuid,b.pcb?.parentProjectUuid,b.schematic?.parentProjectUuid]
        .some(v=>v&&v!==info.projectId)))throw Error('SCOPE-BLOCKED Board 归属工程不符');
    if(matches?.length>1)throw Error('SCOPE-BLOCKED 当前文档对应多个 Board，请核对归属');
    if(matches?.length===1){
      info.board=matches[0].name;
      info.schematicId=matches[0].schematic?.uuid;
      info.pcbId=matches[0].pcb?.uuid;
    }
  }
  return info;
}
export const identityCode='return await ('+identity.toString()+')(eda,true);';
export const netlistCode=`const file = await eda.sch_ManufactureData.getNetlistFile();
if (!file) throw new Error("原理图网表未生成");
const { components } = JSON.parse(await file.text());
if (!components || typeof components !== "object") throw new Error("网表缺少 components");
const out = Object.create(null);
for (const component of Object.values(components)) {
  const designator = component.props?.Designator;
  if (!designator || !component.pinInfoMap) continue;
  for (const [pin, info] of Object.entries(component.pinInfoMap)) {
    const key = designator + "." + pin;
    if (Object.hasOwn(out, key)) throw new Error("网表引脚重复: " + key);
    out[key] = info?.net || null;
  }
}
return out;`;
export const sheetNetlistCode=`
const barrier=await eda.sch_Document.waitForAllDocsConsistent({timeoutMs:60000});
if(barrier?.ok!==true||barrier.timeout)throw Error('原理图屏障未通过');
`+netlistCode;

// Dedicated design command. No Board creation, document switching or reassignment.
async function schematicPcb(eda,a){
  async function inspect(){
    if(!await eda.dmt_Project.waitForReady(a.projectId,20000))throw Error('工程树未就绪');
    const doc=await eda.dmt_SelectControl.getCurrentDocumentInfo();
    const page=await eda.dmt_Schematic.getCurrentSchematicPageInfo();
    if(!doc||!page||doc.uuid!==a.documentId||page.uuid!==doc.uuid||page.parentSchematicUuid!==a.schematicId)
      throw Error('当前原理图页变化');
    const list=await eda.dmt_Board.getAllBoardsInfo();
    const boards=list.filter(b=>b.name===a.board||(b.schematic&&b.schematic.uuid===a.schematicId));
    const b=boards[0];
    if(boards.length!==1||b.name!==a.board||!b.schematic||b.schematic.uuid!==a.schematicId||
        [b,b.schematic,b.pcb].some(o=>o&&o.parentProjectUuid&&o.parentProjectUuid!==a.projectId))
      throw Error('原理图所属 Board 已变化');
    const pcbs=await eda.dmt_Pcb.getAllPcbsInfo();
    const match=pcbs.filter(p=>p.parentBoardName===a.board);
    if(!b.pcb&&!match.length)return null;
    if(!b.pcb||match.length!==1||match[0].uuid!==b.pcb.uuid)
      throw Error('Board 与 PCB 目录不一致，请核对编辑器工程树，未授权自动改挂');
    const p=await eda.dmt_Pcb.getPcbInfo(b.pcb.uuid);
    if(!p||p.uuid!==b.pcb.uuid||p.parentProjectUuid!==a.projectId||p.parentBoardName!==a.board)
      throw Error('PCB 归属未确认');
    return {pcbId:p.uuid,name:p.name};
  }
  const existing=await inspect();
  if(a.pcbId&&(!existing||existing.pcbId!==a.pcbId))throw Error('本轮目标 PCB 已变化，请核对工程树');
  if(existing)return {...existing,created:false};
  if(!a.create)return {missing:true};
  const project=await eda.dmt_Project.getCurrentProjectInfo();
  const page=await eda.dmt_Schematic.getCurrentSchematicPageInfo();
  if(!project||(project.uuid||project.projectUuid)!==a.projectId||!page||page.uuid!==a.documentId||
     page.parentSchematicUuid!==a.schematicId)throw Error('创建前工程或原理图发生变化');
  const pcbId=await eda.dmt_Pcb.createPcb(a.board);
  if(!pcbId)throw Error('未取得新 PCB UUID，请核对工程树，禁止重复创建');
  try{
    const p=await inspect();
    if(!p||p.pcbId!==pcbId)throw Error('新 PCB 未归属当前 Board');
    return {...p,created:true};
  }catch(err){throw Error('已创建 '+pcbId+'，请保留现场，不重复创建。'+err.message)}
}
export const schematicPcbCode='return await ('+schematicPcb.toString()+')(eda,__CLI__.args);';

const metadata=new Set([
  'dmt_Project.getCurrentProjectInfo','dmt_SelectControl.getCurrentDocumentInfo',
  'dmt_Board.getAllBoardsInfo','dmt_Pcb.getAllPcbsInfo',
  'dmt_Schematic.getCurrentSchematicPageInfo','dmt_Schematic.getAllSchematicPagesInfo',
  'dmt_Schematic.getSchematicInfo','dmt_Schematic.getSchematicPageInfo','dmt_Pcb.getPcbInfo',
  'dmt_EditorControl.waitForDocumentReady','dmt_EditorControl.zoomTo','dmt_EditorControl.zoomToRegion',
  'dmt_EditorControl.zoomToSelectedPrimitives','dmt_EditorControl.zoomToAllPrimitives','dmt_Pcb.getCurrentPcbInfo',
  'dmt_Project.waitForReady','dmt_Project.getReadyState','dmt_Board.getCurrentBoardInfo','dmt_Board.getBoardInfo'
]);
export function checkManagement(code){
  if(code===pageCode||code===copperCode||code===schematicPcbCode)return;
  if(/\b(?:openProject|createProject|deleteProject|copyProject|closeProject|switchProject|virtualOpenProject|createBoard|deleteBoard|modifyBoardName|moveBoard|createPcb|copyPcb|deletePcb|openDocument|activateDocument|closeDocument|moveDocument|copySchematic|createSchematic)\b/i.test(code))
    throw Error('SCOPE-BLOCKED 禁止通过脚本管理工程、改挂 Board、复制原图或任意切换文档。同图册用 workspace focus，建板用 from-schematic，新建用 project-create，保留已打开的工程');
  if(/\b(?:sys_(?:File\w*|Shell|Process|Command\w*)|readFileSync|readdirSync|writeFileSync)\b/i.test(code))
    throw Error('SCOPE-BLOCKED 禁止通过编辑器脚本读取磁盘或执行外部命令');
  for(const m of code.matchAll(/\b(dmt_\w+)(?:\s*\.\s*(\w+))?/gi)){
    if(!metadata.has(m[1]+'.'+m[2]))throw Error('SCOPE-BLOCKED 禁止工程树操作及跨工程查询 '+m[1]);
  }
}

async function checked(eda,expected,inspect,run){
  async function verify(){
    const live=await inspect(eda,Boolean(expected.board||expected.schematicId));
    if((expected.board&&live.board!==expected.board)||
       (expected.schematicId&&live.schematicId!==expected.schematicId)||
       (expected.pcbId&&live.pcbId!==expected.pcbId)||
       (expected.kind==='pcb'&&expected.board&&live.pcbId!==expected.documentId))
      throw Error('SCOPE-BLOCKED Board 或原理图归属变化');
    if(live.projectId!==expected.projectId||live.documentId!==expected.documentId||live.kind!==expected.kind)
      throw Error('SCOPE-BLOCKED 工程、文档或类型已改变，停止写入并核实现场');
  }
  await verify();
  const result=await run();
  await verify();
  return result;
}


// Only this fixed operation can change tabs. The bound identity is supplied by the bridge.
export const navigationCode='/* CLI EDA controlled same-board focus v1 */';
async function navigate(eda,inspect,target,request){
  const {action,documentId}=request;
  const sheet=action==='sheet'||action==='peek';
  const from=await inspect(eda,true);
  function member(p){
    if(p.projectId!==target.projectId||p.board!==target.board||p.schematicId!==target.schematicId||
      (target.pcbId&&p.pcbId!==target.pcbId))throw Error('SCOPE-BLOCKED 工程、Board 或图册变化');
  }
  member(from);
  const desired=p=>p.kind===(sheet?'schematic':'pcb')&&p.documentId===documentId;
  if(!desired(from)&&(action==='restore'?from.kind!=='schematic'||from.documentId!==request.source:
      from.kind!==target.kind||from.documentId!==target.documentId))
    throw Error('SCOPE-BLOCKED 起始文档变化，先只读核对现场');
  if(sheet){
    const pages=await eda.dmt_Schematic.getAllSchematicPagesInfo();
    const matches=pages.filter(p=>p.uuid===documentId);
    if(matches.length!==1||matches[0].parentSchematicUuid!==target.schematicId||
        matches[0].parentProjectUuid&&matches[0].parentProjectUuid!==target.projectId)
      throw Error('SCOPE-BLOCKED 目标页不唯一或不属本图册');
  }else if(documentId!==from.pcbId||documentId!==target.pcbId){
    throw Error('SCOPE-BLOCKED 目标 PCB 不是已核验关联板');
  }
  const ctl=eda.dmt_EditorControl;
  if(!desired(from)){
    if(!ctl?.openDocument||!ctl.activateDocument||!ctl.waitForDocumentReady)
      throw Error('CLIENT_ACTION 当前版本缺少切页接口，请在客户端点开已核验的目标页');
    const before=await inspect(eda,true);
    member(before);
    if(before.documentId!==from.documentId||before.kind!==from.kind)
      throw Error('SCOPE-BLOCKED 切页前活动文档变化');
    const tab=await ctl.openDocument(documentId);
    if(!tab||await ctl.activateDocument(tab)!==true||await ctl.waitForDocumentReady(tab,45000)!==true)
      throw Error('FOCUS_PENDING 先 identify 核对实际页与就绪状态，不重复发送');
  }else if(ctl?.waitForDocumentReady&&await ctl.waitForDocumentReady(documentId,45000)!==true){
    throw Error('FOCUS_PENDING 目标文档尚未就绪');
  }
  const after=await inspect(eda,true);
  member(after);
  if(!desired(after))throw Error('SCOPE-BLOCKED 激活结果不匹配，保留原绑定');
  return after;
}
function scopedNavigation(input,scope){
  const {target:t,drawing:d}=scope,{action,documentId,source}=input.args??{};
  const uuid=x=>typeof x==='string'&&/^[a-zA-Z0-9_-]{1,160}$/.test(x);
  const pcbId=t.kind==='pcb'?t.documentId:d?.pcbId;
  if(!t.board||!t.schematicId||!uuid(documentId)||scope.mode!=='design'||
     (d&&(d.projectId!==t.projectId||d.board!==t.board||d.schematicId!==t.schematicId||
       (t.kind==='pcb'&&d.pcbId!==t.documentId)))||
     !(action==='sheet'&&t.kind==='schematic'&&!d||
       action==='use'&&t.kind==='schematic'&&documentId===pcbId||
       action==='peek'&&t.kind==='pcb'||
       action==='restore'&&t.kind==='pcb'&&uuid(source)&&documentId===pcbId))
    throw Error('SCOPE-BLOCKED 切页仅限绑定图册，原图只读模式只可进入对应 PCB');
  const target=JSON.stringify({...t,pcbId});
  const code='return await ('+navigate.toString()+')(eda,('+identity.toString()+'),'+target+',__CLI__.args);';
  return {...input,code,args:{action,documentId,...(action==='restore'?{source}:{})}};
}

import {stackCode,checkStackCall} from './stack-control.mjs';
import {importCode,checkSync} from './pcb-sync.mjs';
import {claimProject,projectCode} from './project-flow.mjs';
import {guardStage} from './task.mjs';
export function scopedInvoke(input,scope){
  const {code,session,args}=input;
  if(!session||typeof session!=='string')throw Error('缺少 EDA 会话');
  if(code===projectCode)return claimProject(input,scope);
  if(code===identityCode&&args===undefined)return input;
  const target=scope?.target;
  if(!target||target.sessionId!==session)throw Error('SCOPE-BLOCKED 未绑定或会话已改变，先运行 workspace.mjs status 与 identify');
  if(code===navigationCode){
    if(args?.action==='use')guardStage(scope,'placement');
    return scopedNavigation(input,scope);
  }
  if(code===schematicPcbCode&&args?.create)guardStage(scope,'placement');
  if(code===copperCode)guardStage(scope,'routing');
  if(code===stackCode)checkStackCall(input,scope);
  if(code===importCode)checkSync(input,scope);
  const drawing=scope.drawing;
  if(code===schematicPcbCode){
    if(!drawing||scope.mode!=='design'||target.kind!=='schematic'||args?.projectId!==target.projectId||
       args.documentId!==target.documentId||args.board!==drawing.board||args.schematicId!==drawing.schematicId||
       args.pcbId!==drawing.pcbId||typeof args.create!=='boolean')
      throw Error('SCOPE-BLOCKED 仅允许当前原理图对应的原 Board');
  }
  if(drawing&&target.kind==='schematic'&&code!==schematicPcbCode&&code!==sheetNetlistCode)
    throw Error('SCOPE-BLOCKED 本轮原理图仅用于导出网表和核对目标 PCB');
  const readingSheet=code===sheetNetlistCode&&target.kind==='pcb';
  if(readingSheet&&(!target.board||!target.schematicId||!args?.documentId||typeof args.documentId!=='string'||Object.keys(args).length!==1))
    throw Error('SCOPE-BLOCKED 核实目标 PCB 的 Board 与原理图页 UUID');
  const expected=readingSheet?{...target,pcbId:target.documentId,documentId:args.documentId,kind:'schematic'}:target;
  const sch=expected.kind==='schematic';
  if((code===pageCode&&!sch)||(code===copperCode&&sch))
    throw Error('SCOPE-BLOCKED 专项操作与文档类型不符');
  const src=code.replace(/\[\s*['"\x60](\w+)['"\x60]\s*\]/g,'.$1').replace(/\?\s*\./g,'.');
  if(!sch&&/\bpcb_Primitive(?:Pour|Poured|Fill|Via|Line|Arc)\s*\.\s*(?:create|modify|delete|rebuild)/i.test(src))
    guardStage(scope,'routing');
  const foreign=sch?'pcb_':'sch_';
  for(const m of src.matchAll(/\b((?:pcb|sch)_\w+)(?:\s*\.\s*(\w+))?/gi)){
    if(m[1].toLowerCase().startsWith(foreign))
      throw Error('SCOPE-BLOCKED 跨文档操作，请核对当前激活的文档');
  }
  if(/\b(?:sch|pcb)_Source\w+/.test(src)){
    if(!sch||/\b(?:projectId|projectUuid|pageName|schematicName)\s*:\s*['"\x60]/.test(src))
      throw Error('SCOPE-BLOCKED Source 地址必须使用当前页参数，禁止硬编码工程或跨页');
  }
  for(const key of ['projectId','documentId','sessionId','kind']){
    if(args?.[key]!=null&&args[key]!==expected[key])throw Error('SCOPE-BLOCKED 参数与锁定身份不同 '+key);
  }
  const guard=JSON.stringify(expected);
  // Dynamic arguments stay in __CLI__.args. Check the Source page as well as
  // the active canvas because Source addresses can name a different sheet.
  const pageCheck=sch&&!readingSheet?[
    'const a=__CLI__.args;',
    'if(a?.pageName!=null||a?.schematicName!=null){',
    ' const p=await eda.dmt_Schematic.getCurrentSchematicPageInfo();',
    ' const s=await eda.dmt_Schematic.getSchematicInfo(p.parentSchematicUuid);',
    ' if(p.uuid!=='+JSON.stringify(target.documentId)+'||p.name!==a.pageName||s.name!==a.schematicName)throw Error("SCOPE-BLOCKED Source 页不符");',
    '}'
  ].join('\n'):'';
  const wrapped='return await ('+checked.toString()+')(eda,'+guard+',('+identity.toString()+'),async()=>{\n'+
    pageCheck+'\nreturn await (async()=>{\n'+code+'\n})();\n});';
  return {...input,code:wrapped};
}
