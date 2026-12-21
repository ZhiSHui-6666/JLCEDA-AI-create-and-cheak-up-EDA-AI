import {randomUUID} from 'node:crypto';
// Read-only exports from the active project. Do not fall back to remote libraries.
import {bindEvidence,boardKey} from './pcb-quality.mjs';

async function attributes(eda,projectId){
  const components=await eda.pcb_PrimitiveComponent.getAll();
  const fp={},errors=[],attr=[];
  for(const c of components){
    const f=c.getState_Footprint();
    if(!f?.uuid||f.libraryUuid!==projectId){errors.push('无法确认工程库封装 '+c.getState_Designator());continue}
    if(Object.hasOwn(fp,f.uuid))continue;
    try{
      const source=await eda.lib_Footprint.getDocumentSource(f.uuid,f.libraryUuid);
      if(!source)throw Error('封装源缺失');
      fp[f.uuid]=source.split(/\r?\n/).filter(l=>/^\{"type":"(POLY|FILL|VIA)"/.test(l)).join('\n');
    }catch(e){errors.push('封装源缺测 '+c.getState_Designator())}
  }
  for(const a of await eda.pcb_PrimitiveAttribute.getAll()){
    if(!a.getState_ValueVisible())continue;
    const row={};
    for(const k of ['ParentPrimitiveId','Key','Value','X','Y','Rotation','Layer','FontSize','ValueVisible','AlignMode','LineWidth'])
      row[k]=a['getState_'+k]();
    attr.push(row);
  }
  return {fp,attr,errors};
}

// One export, sliced before base64 encoding. The export is private to a single transfer.
async function exportArchive(eda,{kind,key,offset,release}){
  if(release){delete globalThis[key];return true}
  const api=eda.pcb_ManufactureData;
  const f=offset?globalThis[key]:kind==='obj'?await api.get3DFile('local','obj',['Component Model'],'Parts',false):await api.getGerberFile('local');
  if(!f?.size||f.size>22000000)throw Error(kind+' 导出缺失或超过 22 MB');
  const step=3000000;
  if(!offset&&f.size>step){
    globalThis[key]=f;
    if(typeof setTimeout==='function')setTimeout(()=>{delete globalThis[key]},180000)?.unref?.();
  }
  const chunk=f.size>step?f.slice(offset,offset+step):f;
  const content=await new Promise((resolve,reject)=>{
    const fr=new FileReader();
    fr.onload=()=>resolve(String(fr.result).split(',')[1]);
    fr.onerror=()=>reject(Error('只读导出失败'));
    fr.readAsDataURL(chunk);
  });
  if(offset+chunk.size>=f.size)delete globalThis[key];
  return {size:f.size,content,bytes:chunk.size};
}

export async function transfer(read,kind){
  const key='__cli_export_'+randomUUID(),chunks=[];
  let offset=0,total;
  try{
    do{
      const {size,bytes,content}=await read(exportArchive,{kind,key,offset});
      total??=size;
      if(!Number.isSafeInteger(size)||size!==total||size>22000000||!(bytes>0)||
          bytes!==Math.min(3000000,size-offset)||Buffer.byteLength(content,'base64')!==bytes)
        throw Error('导出块长度不符');
      chunks.push(content);offset+=bytes;
    }while(offset<total);
    return chunks.join('');
  }finally{
    if(offset!==total)try{await read(exportArchive,{kind,key,release:true})}catch{}
  }
}

export async function collectEvidence(cli,b,readAgain){
  const read=async(fn,arg)=>{
    await cli.requireDocument('pcb',b.target);
    const result=await cli.exec('return await ('+fn.toString()+')(eda,__CLI__.args.value)',150000,{value:arg});
    await cli.requireDocument('pcb',b.target);
    return result;
  };
  const data=await read(attributes,b.target.projectId);
  for(const kind of ['gerber','obj']){
    try{
      data[kind]=await transfer(read,kind);
    }catch(e){data.errors.push(kind+' '+e.message)}
  }
  const again=await readAgain();
  const second=await read(attributes,b.target.projectId);
  if(boardKey(b)!==boardKey(again)||JSON.stringify(data.attr)!==JSON.stringify(second.attr)||
     JSON.stringify(data.fp)!==JSON.stringify(second.fp)||second.errors.length)
    throw Error('导出期间 PCB 布局、走线、封装或位号有变化或缺测，重新采集');
  return bindEvidence(b,data);
}
