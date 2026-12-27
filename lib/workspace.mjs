// Project selection is needed only for editor operations. Offline files and
// libraries do not depend on an editor, a session or a fresh work directory.
import * as fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {guardStage} from './task.mjs';
import {dirname,join, relative, resolve, sep, isAbsolute} from 'node:path';

const root = fileURLToPath(new URL('../',import.meta.url));
const scopeName='.eda-scope.local.json';
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,160}$/.test(v);
function deny(message){throw Error('SCOPE-BLOCKED '+message)}
const invalid=s=>!s||/[. ]$|[:<>"|?*\x00-\x1f]|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(s);

function targetOf(actual){
  if(!actual||![actual.projectId,actual.documentId,actual.sessionId].every(id)||
     !['pcb','schematic'].includes(actual.kind))deny('需核实会话、工程、文档和类型');
  const {projectId,documentId,sessionId,kind,board,schematicId}=actual;
  const result={projectId,documentId,sessionId,kind};
  if(board!=null){
    if(typeof board!=='string'||!board.trim())deny('无效 Board');
    result.board=board;
  }
  if(schematicId!=null){
    if(!id(schematicId))deny('无效原理图 UUID');
    result.schematicId=schematicId;
  }
  return result;
}

function validate(s){
  if(!s||![1,2].includes(s.version)||typeof s.name!=='string'||s.name.length>172||
     /[\\/]/.test(s.name)||invalid(s.name))deny('工作目录名或记录无效');
  // A pre-upgrade test target must never silently become a write target.
  if(s.version===1&&s.mode!=='design')return null;
  const target=s.target==null?null:targetOf(s.target);
  const result={version:2,mode:'design',name:s.name,target};
  if(s.review){
    if(!target||!['schematic','placement'].includes(s.review.until))deny('验收范围与目标不符');
    result.review={until:s.review.until};
  }
  if(s.drawing){
    const {projectId,schematicId,board,pcbId}=s.drawing;
    if(!target||target.projectId!==projectId||!id(schematicId)||typeof board!=='string'||!board.trim()||
       (pcbId!==null&&!id(pcbId))||(target.kind==='pcb'&&target.documentId!==pcbId)||
       (target.schematicId&&target.schematicId!==schematicId)||(target.board&&target.board!==board))
      deny('原理图与 PCB 归属变化，请重新核对');
    Object.assign(target,{board,schematicId});
    result.drawing={projectId,board,schematicId,pcbId};
    if(id(s.drawing.sourcePage))result.drawing.sourcePage=s.drawing.sourcePage;
  }
  return result;
}
export function createWorkspace(base){
  base=fs.realpathSync.native(base);
  // Reject lexical escapes before touching the filesystem. Check each existing
  // component, including parents of a not-yet-created output.
  function clean(file){
    const v=file instanceof URL?fileURLToPath(file):file;
    if(typeof v!=='string'||!v||/^[/\\]{2}|^[A-Za-z]:(?![\\/])/.test(v)||
        v.replace(/^[A-Za-z]:[\\/]/,'').split(/[\\/]/).some(p=>p==='..'||p&&p!=='.'&&invalid(p)))
      deny('禁止上溯、设备路径、共享路径和不明确的文件名');
    const rel=relative(base,resolve(v));
    if(!rel||isAbsolute(rel)||rel.split(sep).some(p=>p==='..'||invalid(p)))deny('路径超出本版仓库');
    return rel.split(sep).join('/');
  }
  function verified(rel){
    let p=base;
    for(const part of rel.split('/')){
      p=join(p,part);
      const st=fs.lstatSync(p,{throwIfNoEntry:false});
      if(st&&(st.isSymbolicLink()||(!st.isDirectory()&&(!st.isFile()||st.nlink!==1))||
          relative(p,fs.realpathSync.native(p))!==''))deny('不接受链接、重解析跳转、硬链接或特殊文件');
    }
    return p;
  }
  const metadata=()=>verified(scopeName);
  function status(){
    const path=metadata();
    if(!fs.existsSync(path))return null;
    return validate(JSON.parse(fs.readFileSync(path,'utf8').replace(/^\uFEFF/,'')));
  }
  function update(change){
    const path=metadata(),lock=path+'.lock';
    const fd=fs.openSync(lock,'wx');
    try{
      const current=status();
      const next=validate(change(current));
      if(!next)deny('工作记录无效');
      fs.mkdirSync(verified('Projects/'+next.name),{recursive:true});
      if(JSON.stringify(next)===JSON.stringify(current))return next;
      const tmp=path+'.'+process.pid+'.tmp';
      fs.writeFileSync(tmp,JSON.stringify(next,null,2)+'\n',{flag:'wx',mode:0o600});
      fs.renameSync(tmp,path);
      return next;
    }finally{fs.closeSync(fd);fs.unlinkSync(lock)}
  }
  function init({name}){
    return update(old=>old?.name===name?old:{version:2,name,target:null});
  }
  function choose(old,actual,options={}){
    const target=targetOf(actual);
    const changed=old?.target&&old.target.projectId!==target.projectId;
    if(changed&&options.project!==target.projectId)
      deny('当前工程已改变，请核对用户指定工程后显式传 --project');
    const name=options.name??(!changed&&old?.name||'eda-'+target.projectId);
    if(changed&&name===old.name)deny('请为不同工程使用各自的输出目录');
    const same=old?.target&&!changed&&target.board===old.target.board&&
      (target.schematicId&&target.schematicId===old.target.schematicId||target.documentId===old.target.documentId);
    if(old?.review&&!changed&&!same)deny('验收范围绑定在原图册，先核对 Board 和本轮要求');
    const next={version:2,name,target,...(same&&old.review?{review:old.review}:{})};
    if(target.kind==='pcb')guardStage(next,'placement');
    return next;
  }
  function fromSchematic(actual,options={}){
    return update(old=>{
      const next=choose(old,actual,options);
      guardStage(next,'placement');
      const {kind,projectId,board,schematicId}=next.target;
      if(kind!=='schematic'||!board||!schematicId)deny('请打开已有原理图页，核实其所属 Board');
      const d=old?.drawing;
      const same=d&&d.projectId===projectId&&d.board===board&&d.schematicId===schematicId;
      next.drawing={projectId,board,schematicId,pcbId:same?d.pcbId:null,sourcePage:actual.documentId};
      return next;
    });
  }
  function rememberPcb(page,pcbId){
    return update(s=>{
      if(!s?.drawing||!id(pcbId)||s.target.kind!=='schematic'||
         ['projectId','sessionId','documentId','board','schematicId'].some(k=>s.target[k]!==page[k])||
         (s.drawing.pcbId&&s.drawing.pcbId!==pcbId))deny('保存 PCB 身份前目标已变化');
      return {...s,drawing:{...s.drawing,pcbId}};
    });
  }
  function bind(expected,actual,from,options={}){
    return update(old=>{
      if(Object.hasOwn(options,'expectedScope')&&JSON.stringify(old)!==JSON.stringify(options.expectedScope))
        deny('切页期间绑定已变化，先核对目标');
      const next=choose(old,actual,options);
      if(!expected||['sessionId','projectId','documentId','kind'].some(k=>actual[k]!==expected[k]))
        deny('活动目标与预期不一致');
      if(from&&old?.target?.documentId!==from)deny('切换前文档已变化');
      if(options.related){
        const d=old?.drawing;
        if(!d||actual.kind!=='pcb'||actual.projectId!==d.projectId||actual.schematicId!==d.schematicId||
           actual.board!==d.board||actual.documentId!==d.pcbId||actual.pcbId!==d.pcbId)
          deny('请打开当前原理图所属 Board 的对应 PCB');
        next.drawing=d;
      }else if(actual.kind==='pcb'&&old?.drawing&&old.target.documentId===actual.documentId&&old.target.projectId===actual.projectId){
        next.drawing=old.drawing;
      }
      return next;
    });
  }
  function check(file,write=false){
    const rel=clean(file);
    if(/(^|\/)(?:\.git|\.eda-scope[^/]*|config\.local\.json|\.env(?:\..*)?)(?:\/|$)/i.test(rel))
      deny('此文件属于工作区配置或凭据');
    if(write&&(/^(?:tools|lib|test|docs|\.dsh|PCB设计基础)\//i.test(rel)||
       /^(?:AGENTS\.md|README\.md|package\.json|LICENSE)$/i.test(rel)||
       !/\.(?:json|jsonl|md|txt|csv|svg|png|jpg|jpeg|pdf|zip|html|docx|xlsx|tsv|ya?ml|dxf|gbr|drl)$/i.test(rel)))
      deny('请使用设计输出路径，勿覆盖工具、规则或原始资料');
    return verified(rel);
  }
  function review(until,instruction){
    return update(s=>{
      if(!s?.target||!['schematic','placement','routing'].includes(until))deny('绑定目标后按任务范围设置 schematic、placement 或 routing');
      if(s.review?.until===until)return s;
      if(!instruction?.trim())deny('用 --instruction 记录本轮实际要求，不需要用户重复授权');
      if(until==='schematic'&&(s.target.kind!=='schematic'||s.drawing))deny('原理图验收点需要原理图编辑绑定');
      const next={...s};
      if(until==='routing')delete next.review;
      else next.review={until};
      return next;
    });
  }
  return {status,init,fromSchematic,rememberPcb,bind,check,review};
}
export const workspace=createWorkspace(root);
export const inputPath=f=>workspace.check(f);
export const outputPath=f=>workspace.check(f,true);
export const readFileSync=(file,...args)=>fs.readFileSync(inputPath(file),...args);
export function prepareOutput(file,{exclusive=false}={}){
  const path=outputPath(file);
  fs.mkdirSync(dirname(path),{recursive:true});
  outputPath(file);
  if(exclusive){
    if(fs.existsSync(path))throw Error('输出已存在，请使用新的 --out');
    // Test actual write permission in the destination before any board mutation.
    const probe=path+'.'+process.pid+'.preflight';
    const fd=fs.openSync(probe,'wx',0o600);
    fs.closeSync(fd);fs.unlinkSync(probe);
  }
  return path;
}
export const writeFileSync=(file,...args)=>fs.writeFileSync(prepareOutput(file),...args);
