import {readBoard,inventoryProof} from './pcb-readback.mjs';
// Narrow bridge operations. The checks prevent common mistakes in generated
// scripts. This module is not a security boundary for arbitrary JavaScript.
async function ensurePage(eda,args){
  const api=eda.dmt_Schematic,P=eda.dmt_Project;
  const doc=await api.getCurrentSchematicPageInfo();
  if(!doc?.parentSchematicUuid||doc.uuid!==args.documentId||
      args.schematicId&&args.schematicId!==doc.parentSchematicUuid)throw Error('活动页或图册变化');
  const key=v=>v.trim().toLowerCase();
  async function list(){
    if(P.waitForReady&&await P.waitForReady(args.projectId,15000)!==true)throw Error('工程树尚未就绪，回读页清单');
    const project=await P.getCurrentProjectInfo(),now=await api.getCurrentSchematicPageInfo();
    if((project?.uuid||project?.projectUuid)!==args.projectId||now?.uuid!==doc.uuid||
       now.parentSchematicUuid!==doc.parentSchematicUuid)throw Error('活动页或工程已变化');
    const rows=await api.getAllSchematicPagesInfo();
    if(!Array.isArray(rows))throw Error('页清单缺测');
    const pages=rows.filter(p=>p.parentSchematicUuid===doc.parentSchematicUuid);
    if(!pages.some(p=>p.uuid===doc.uuid)||new Set(pages.map(p=>p.uuid)).size!==pages.length||
       pages.some(p=>!p.name?.trim()||!p.uuid||p.parentProjectUuid&&p.parentProjectUuid!==args.projectId))
      throw Error('页清单缺少活动页或归属冲突，先核对 UUID，禁止重建');
    return pages.map(({uuid,name})=>({uuid,name}));
  }
  const pages=await list();
  if(args.action==='list')return {status:'PAGES',pages,active:doc.uuid};
  if(!args.name?.trim())throw Error('缺少页名');
  const find=rows=>rows.filter(p=>key(p.name)===key(args.name));
  const current=find(pages);
  if(current.length>1)throw Error('同名页面不唯一，按 UUID 核对');
  const rename=args.action==='rename';
  if(rename){
    const prior=pages.find(p=>p.uuid===args.uuid);
    if(!prior||current.length&&current[0].uuid!==args.uuid)throw Error('页 UUID 不属于当前图册或名称冲突');
    if(prior.name===args.name)return {status:'REUSE',id:prior.uuid};
    if(prior.name!==args.oldName)throw Error('改名前页名已变化');
  }else{
    if(args.uuid&&current[0]?.uuid!==args.uuid)throw Error('已登记页面缺失或 UUID 不同，保留现场并查找原页，禁止新建');
    if(current.length)return {status:'REUSE',id:current[0].uuid};
    if(!args.create)return {status:'ABSENT'};
  }
  const id=rename?args.uuid:await api.createSchematicPage(doc.parentSchematicUuid);
  if(!id||!rename&&pages.some(p=>p.uuid===id))throw Error('创建未确认，先回读页面清单');
  const after=await list(),created=after.find(p=>p.uuid===id);
  if(!created||find(after).some(p=>p.uuid!==id)||rename&&created.name!==args.oldName)
    return {status:'CHECK_NAME',id};
  if(created.name!==args.name&&await api.modifySchematicPageName(id,args.name)!==true)
    return {status:'CHECK_NAME',id};
  const matches=find(await list());
  return {status:matches.length===1&&matches[0].uuid===id&&matches[0].name===args.name?
    (rename?'RENAMED':'CREATED'):'CHECK_NAME',id};
}
async function addCopper(eda,args){
  const doc=await eda.dmt_SelectControl.getCurrentDocumentInfo();
  const project=await eda.dmt_Project.getCurrentProjectInfo();
  if(!doc||doc.uuid!==args.documentId||(project.uuid||project.projectUuid)!==args.projectId||
     !args.items.length||args.items.length>5)throw Error('PCB 目标或批量异常');
  const ids=[];
  for(const p of args.items){
    const obj=p.kind==='via'?await eda.pcb_PrimitiveVia.create(args.net,p.x,p.y,p.hole,p.diameter):
      await eda.pcb_PrimitiveLine.create(args.net,p.layer,p.x,p.y,p.u,p.v,p.width,false);
    if(!obj?.getState_PrimitiveId())throw Error('写入结果缺测，先回读已写对象 '+ids.join(','));
    ids.push(obj.getState_PrimitiveId());
  }
  return ids;
}
export const pageCode='return await ('+ensurePage.toString()+')(eda,__CLI__.args)';
// Only a fixed read-only capture is joined to the individually guarded write.
export const copperCode=`
const start=Date.now();
const ids=await (${addCopper.toString()})(eda,__CLI__.args);
if(__CLI__.args.readback!==true)return ids;
const written=Date.now();
const board=await (async()=>{${readBoard}})();
if(__CLI__.args.before){
  let proof;
  try{proof=await (${inventoryProof.toString()})(board,ids)}catch{}
  if(proof===__CLI__.args.before){
    const pick=a=>ids.includes(a.id);
    const delta={before:proof,Line:board.Line.filter(pick),Via:board.Via.filter(pick),rats:board.rats,drc:board.drc};
    return {ids,delta,writeMs:written-start,readMs:Date.now()-written};
  }
}
return {ids,board,writeMs:written-start,readMs:Date.now()-written};`;
