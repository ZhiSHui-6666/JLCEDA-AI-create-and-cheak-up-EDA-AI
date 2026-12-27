// Mock only. No network or user project is opened.
import assert from 'node:assert/strict';
const projectId='sample',board='Main',schematicId='sch-id';
let kind=process.env.KIND||'sheet',state=process.env.STATE;
let pcbId=['present','stale'].includes(state)?'pcb-id':null;
let created=0;
const pcb=()=>pcbId&&({uuid:pcbId,name:'PCB1',parentProjectUuid:projectId,parentBoardName:board});
const eda={
 dmt_Project:{getCurrentProjectInfo:()=>({uuid:projectId}),waitForReady:x=>x===projectId},
 dmt_SelectControl:{getCurrentDocumentInfo:()=>({uuid:kind==='sheet'?'sheet-id':(kind==='other'?'wrong-id':'pcb-id'),documentType:kind==='sheet'?1:3})},
 dmt_Schematic:{getCurrentSchematicPageInfo:()=>({uuid:'sheet-id',parentSchematicUuid:schematicId})},
 dmt_Board:{getAllBoardsInfo:()=>[{name:board,parentProjectUuid:projectId,schematic:{uuid:schematicId},pcb:pcb()}]},
 dmt_Pcb:{
   getAllPcbsInfo:()=>state==='stale'||!pcbId?[]:[pcb()],
   getPcbInfo:id=>id===pcbId&&pcb(),
   createPcb:name=>{
     assert.equal(name,board);assert.equal(pcbId,null);assert.equal(++created,1);
     if(state==='floating')return 'unowned';
     return pcbId='pcb-id';
   }
 },
 sch_Document:{waitForAllDocsConsistent:()=>({ok:true})},
 sch_ManufactureData:{getNetlistFile:()=>({text:()=>JSON.stringify({components:[{props:{Designator:'U2'},pinInfoMap:{'A1':{net:'DQ1'}}}]})})}
};
if(state==='workflow'){
 const sheet={uuid:'sheet-id',parentSchematicUuid:schematicId,name:'P1'};
 const pages=[sheet];
 Object.assign(eda.dmt_Schematic,{getSchematicInfo:()=>({name:'S1'}),getCurrentSchematicPageInfo:()=>sheet,
   getAllSchematicPagesInfo:()=>pages,createSchematicPage:()=>{pages.push({...sheet,uuid:'p2',name:'P2'});return 'p2'},
   modifySchematicPageName:(id,name)=>{pages.find(p=>p.uuid===id).name=name;return true}});
 eda.dmt_EditorControl={openDocument:x=>x,activateDocument:x=>{kind=x==='pcb-id'?'pcb':'sheet';return true},
   waitForDocumentReady:()=>true};
 for(const type of ['Component','Pad','Line','Via','Arc','Polyline','Fill','Pour','Poured','String'])
   eda['pcb_Primitive'+type]={getAll:()=>[]};
 const obj=row=>Object.fromEntries(Object.entries(row).map(([k,v])=>['getState_'+k,()=>v]));
 eda.pcb_Document={importChanges:(id,force)=>{
   assert.equal(force,undefined);assert.equal(id,schematicId);assert.equal(kind,'pcb');
   eda.pcb_PrimitiveComponent.getAll=()=>[obj({PrimitiveId:'C',Designator:'U2',Footprint:{uuid:'FP'},
     X:0,Y:0,Rotation:0,Layer:1,PrimitiveLock:false,Pads:[{primitiveId:'P'}]})];
   eda.pcb_PrimitivePad.getAll=()=>[obj({PrimitiveId:'CP',PadNumber:'A1',Net:'DQ1'})];return true;
 }};
}
if(state==='start'){
 let current,tab,boardReady;
 eda.dmt_Project={getCurrentProjectInfo:()=>current&&{uuid:current},getReadyState:()=>current?'ready':'notLoaded',
   waitForReady:id=>!!current&&id===current,createProject:()=>projectId,getProjectInfo:uuid=>({uuid}),
   openProject:id=>{current=id;return true}};
 eda.dmt_Board={getAllBoardsInfo:()=>boardReady?[{name:board,schematic:{uuid:schematicId},pcb:pcb()}]:[],
   createBoard:()=>{boardReady=true;pcbId='pcb-id';return board}};
 eda.dmt_Schematic.getAllSchematicsInfo=()=>[];
 eda.dmt_Schematic.getAllSchematicPagesInfo=()=>[{uuid:'sheet-id',parentSchematicUuid:schematicId,name:'P1'}];
 eda.dmt_SelectControl.getCurrentDocumentInfo=()=>tab&&{uuid:tab,documentType:1};
 eda.dmt_EditorControl={openDocument:x=>x,activateDocument:x=>{tab=x;return true},waitForDocumentReady:()=>true};
}
globalThis.fetch=async(url,opts)=>{
 const {id,method,params}=JSON.parse(opts.body);
 const send=value=>Response.json({jsonrpc:'2.0',id,result:value});
 if(method==='initialize')return send({protocolVersion:'2025-06-18'});
 if(method==='notifications/initialized')return new Response(null,{status:202});
 const {path,input}=params.arguments;
 if(path==='session.list')return send({structuredContent:{ok:true,value:[{sessionId:'test'}]}});
 assert.equal(path,'invoke');
 const run=new Function('eda','EDMT_EditorDocumentType','__CLI__','return (async()=>{'+input.code+'})()');
 const value=await run(eda,{SCHEMATIC_PAGE:1,PCB:3},{args:input.args});
 return send({structuredContent:{ok:true,value}});
};
