// Mock only. No network or user project is opened.
import assert from 'node:assert/strict';
const projectId='sample',board='Main',schematicId='sch-id';
const kind=process.env.KIND||'sheet',state=process.env.STATE;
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
