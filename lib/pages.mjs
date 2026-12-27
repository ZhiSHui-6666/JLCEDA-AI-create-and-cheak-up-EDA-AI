import {journal,validId} from './project-flow.mjs';
import {pageCode} from './controlled.mjs';

const key=s=>s.trim().toLowerCase();
export async function managePages(cli,store,focus,mode,v){
  const scope=store.status(),t=scope?.target;
  if(t?.kind!=='schematic'||!t.board||!validId(t.schematicId)||scope.drawing||t.sessionId!==cli.session.sessionId)
    throw Error('先直接绑定要编辑的图册，原图只读时不要改页');
  const target=await cli.requireDocument('schematic',t);
  const call=args=>cli.exec(pageCode,90000,{projectId:t.projectId,documentId:t.documentId,schematicId:t.schematicId,...args});
  await cli.waitConsistent();
  if(mode==='list')return call({action:'list'});
  const names=mode==='batch'?v.names?.split(/[,，]/).map(x=>x.trim()):[v.name?.trim()];
  if(!names?.length||names.some(n=>!n||/[\x00-\x1f]/.test(n))||new Set(names.map(key)).size!==names.length||
     mode==='rename'&&(!validId(v.uuid)||v.create)||mode==='batch'&&v.uuid)
    throw Error('核对页名、重复项和改名对象 UUID');
  const path='Projects/'+scope.name+'/pages-'+t.projectId+'-'+t.schematicId+'.json';
  const result=await journal(store,path,async(prior,save)=>{
    const book=prior??{project:t.projectId,schematic:t.schematicId,board:t.board,records:[]};
    if(book.project!==t.projectId||book.schematic!==t.schematicId||book.board!==t.board)
      throw Error('页回执与目标不符');
    const {pages}=await call({action:'list'});
    const lookup=name=>book.records.find(p=>key(p.name)===key(name));
    const results=[];
    for(const name of names){
      let row=lookup(name);
      const before=pages.find(p=>p.uuid===v.uuid);
      const current=pages.filter(p=>key(p.name)===key(name));
      if(current.length>1||row?.retired||row?.id&&v.uuid&&v.uuid!==row.id)
        throw Error('同名、旧名或 UUID 冲突，先 list 核对页清单');
      if(mode==='rename'&&(!before||current.some(p=>p.uuid!==v.uuid)))
        throw Error('目标页不属于本图册或新页名冲突');
      const expected=v.uuid||row?.id;
      if(mode!=='rename'&&expected&&current[0]?.uuid!==expected)
        throw Error('已登记图页丢失或 UUID 变化，保留原页，禁止新建替代');
      if(row?.pending&&!current.length&&mode!=='rename'){
        results.push({name,status:'CHECK_NAME',id:row.id,prior:row.prior,next:'先 list 比对新增 UUID，确认后按 UUID rename，不重建'});
        continue;
      }
      if(mode==='rename'&&row?.pending&&!row.id&&row.prior?.includes(v.uuid))
        throw Error('此前已存在的页不能替代待核对的新页');
      if(row?.pending&&current.length&&!row.id&&row.prior?.includes(current[0].uuid))
        throw Error('已有页面发生变化，不能将它认作新页');
      if(!row){row={name};book.records.push(row)}
      if(mode==='rename'||!current.length&&v.create){
        Object.assign(row,{pending:true,prior:pages.map(p=>p.uuid),id:expected});
        save(book);
      }
      const r=await call({action:mode==='rename'?'rename':'ensure',name,uuid:expected,oldName:before?.name,
        create:!!v.create&&!current.length});
      if(!r?.status)throw Error('未取得图页结果，先 list 核对');
      if(r.id)row.id=r.id;
      if(['CREATED','REUSE','RENAMED'].includes(r.status)){
        if(mode==='rename'&&key(before.name)!==key(name)){
          const old=lookup(before.name);
          if(old)old.retired=true;
        }
        delete row.pending;delete row.prior;
      }
      save(book);
      results.push({name,...r});
      if(r.status==='CHECK_NAME')break;
      if(['RENAMED','CREATED'].includes(r.status))await cli.waitConsistent();
    }
    if(mode==='batch')return {status:results.every(r=>['REUSE','CREATED'].includes(r.status))?'READY':'PENDING',
      results,active:t.documentId,next:'用 workspace focus --document 页UUID 切到指定页'};
    return results[0];
  });
  if(!v.stay&&['REUSE','CREATED','RENAMED'].includes(result.status)&&result.id!==target.documentId){
    try{result.active=(await focus(cli,store,'focus',result.id)).target.documentId}
    catch(e){result.focusIssue=e.message;result.next='先 identify 核对活动页，保留已返回的 UUID，不重复建页'}
  }
  return result;
}
