import {readBoard,inventoryProof} from './pcb-readback.mjs';
// Narrow bridge operations. The checks prevent common mistakes in generated
// scripts. This module is not a security boundary for arbitrary JavaScript.
async function ensurePage(eda,args){
  const doc=await eda.dmt_Schematic.getCurrentSchematicPageInfo();
  const project=await eda.dmt_Project.getCurrentProjectInfo();
  if(!doc||doc.uuid!==args.documentId||(project.uuid||project.projectUuid)!==args.projectId||
     !doc.parentSchematicUuid||!args.name?.trim())throw Error('活动页或工程已变化');
  const api=eda.dmt_Schematic;
  const find=async()=>{
    const pages=await api.getAllSchematicPagesInfo();
    if(!Array.isArray(pages)||!pages.some(p=>p.uuid===doc.uuid&&p.parentSchematicUuid===doc.parentSchematicUuid))
      throw Error('页清单缺少活动页，先核对 UUID，禁止重建');
    return pages.filter(p=>p.parentSchematicUuid===doc.parentSchematicUuid&&
      p.name.trim().toLowerCase()===args.name.trim().toLowerCase());
  };
  const current=await find();
  if(current.length>1)throw Error('同名页面不唯一，按 UUID 核对');
  if(args.uuid&&current[0]?.uuid!==args.uuid)throw Error('已登记页面缺失或 UUID 不同，保留现场并查找原页，禁止新建');
  if(current.length===1)return {status:'REUSE',id:current[0].uuid};
  if(!args.create)return {status:'ABSENT'};
  const id=await api.createSchematicPage(doc.parentSchematicUuid);
  if(!id)throw Error('创建未确认，先回读页面清单');
  const info=await api.getSchematicPageInfo(id);
  if(info?.name!==args.name&&await api.modifySchematicPageName(id,args.name)!==true)
    return {status:'CHECK_NAME',id};
  const after=await find();
  return {status:after.length===1&&after[0].uuid===id?'CREATED':'CHECK_NAME',id};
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
