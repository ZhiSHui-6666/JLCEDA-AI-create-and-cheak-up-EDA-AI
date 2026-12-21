import { finite, textBox, shift, validBox, segments, outline, union } from './sch-visual.mjs';

import {canvasWires} from './sch-wire-check.mjs';

export function visibleText(a,c){
  let value=a.getState_ValueVisible()?a.getState_Value():undefined;
  const binding=String(value).match(/^=\{([^}]+)\}$/);
  if(binding){
    const key=binding[1];
    value=key==='Manufacturer Part'?c?.getState_ManufacturerId?.():c?.getState_OtherProperty?.()?.[key];
    if(value==null||!String(value).trim()||/^=\{/.test(String(value)))return '';
  }
  return [a.getState_KeyVisible()?a.getState_Key():null,value].filter(t=>t!=null&&t!=='').join(' ');
}

export async function activeGeometry(c,all){
  const id=c.getState_PrimitiveId();
  // A source geometry response can contain every unit of the package.
  // Match against this instance's canvas pins before forming the body union.
  const subPartName=c.getState_SubPartName?.();
  let geometry=all;
  if(subPartName){
    const raw=await c.getAllPins();
    const pins=Array.isArray(raw)?raw:raw?.pins??raw?.list;
    if(!Array.isArray(pins)||!pins.length)throw Error('子部件引脚缺测 '+id);
    const seen=new Set();
    geometry=pins.map(pin=>{
      const matches=all.filter(q=>String(q.pinNumber)===String(pin.pinNumber)&&
        Math.abs(q.x-pin.x)<.01&&Math.abs(q.y-pin.y)<.01);
      if(matches.length!==1||seen.has(matches[0]))throw Error('子部件脚号与坐标无法唯一配准 '+subPartName+' '+pin.pinNumber);
      seen.add(matches[0]);return matches[0];
    });
  }
  return geometry;
}

// Uses the installed SCH_SourcePin and canvas APIs. The collector is serialized into the CLI.
async function collect(eda,target,visibleText,activeGeometry){
  const page=await eda.dmt_Schematic.getCurrentSchematicPageInfo();
  if(!page||target.documentId!==page.uuid) throw Error('活动原理图页已改变');
  const width=Number(page.titleBlockData?.Width?.value),height=Number(page.titleBlockData?.Height?.value);
  const byParent=new Map(),hidden=new Set(),missing=[];
  function label(item,text){
    return {text,x:item.getState_X(),y:item.getState_Y(),size:item.getState_FontSize()||12,
      angle:item.getState_Rotation()||0,align:item.getState_AlignMode()||5};
  }
  const components=await eda.sch_PrimitiveComponent.getAll(undefined,false);
  const refs=new Map(components.map(c=>[c.getState_PrimitiveId(),c]));
  for(const a of await eda.sch_PrimitiveAttribute.getAll()){
    const parent=a.getState_ParentPrimitiveId();
    if(!a.getState_KeyVisible()&&!a.getState_ValueVisible()){
      if(a.getState_Key()==='NET') hidden.add(parent);
      continue;
    }
    const text=visibleText(a,refs.get(parent));
    if(!text||/^=\{/.test(text)||a.getState_X()==null||a.getState_Y()==null){
      missing.push([parent,a.getState_Key()]);continue;
    }
    if(!byParent.has(parent)) byParent.set(parent,[]);
    byParent.get(parent).push({...label(a,text),key:a.getState_Key()});
  }
  const props=id=>({id,labels:byParent.get(id)||[],hidden:hidden.has(id)});
  const parts=[],flags=[];
  for(const c of components){
    const id=c.getState_PrimitiveId(),kind=String(c.getState_ComponentType());
    const x=c.getState_X(),y=c.getState_Y();
    if(kind==='netflag') flags.push({...props(id),net:c.getState_Net(),x,y});
    if(kind!=='part') continue;
    const result=await eda.sch_SourcePin.getGeometry({projectId:target.projectId,schematicName:target.schematicName,
      pageName:target.pageName,primitiveId:id});
    if(!result?.ok||!Array.isArray(result.value)||!result.value.length) throw Error('缺少引脚几何 '+id);
    const subPartName=c.getState_SubPartName?.();
    const geometry=await activeGeometry(c,result.value);
    const device=c.getState_Component();
    const selection={uuid:device?.uuid,libraryUuid:device?.libraryUuid,footprintUuid:c.getState_Footprint()?.uuid,
      manufacturerId:c.getState_ManufacturerId(),supplierId:c.getState_SupplierId(),supplier:c.getState_Supplier(),
      properties:c.getState_OtherProperty()??{},name:c.getState_Name()};
    parts.push({...props(id),selection,ref:c.getState_Designator(),at:[x,y],angle:c.getState_Rotation(),mirror:c.getState_Mirror(),
      subPartName,pins:geometry.map(p=>({n:p.pinNumber,x:p.x,y:p.y,side:p.side,body:p.bodyBBox}))});
  }
  const wires=(await eda.sch_PrimitiveWire.getAll()).map(w=>({...props(w.getState_PrimitiveId()),
    net:w.getState_Net(),line:w.getState_Line()}));
  const lines=(await eda.sch_PrimitivePolygon.getAll()).map(p=>p.getState_Line());
  const rects=(await eda.sch_PrimitiveRectangle.getAll()).map(r=>[r.getState_TopLeftX(),r.getState_TopLeftY(),
    r.getState_Width(),r.getState_Height(),r.getState_Rotation()]);
  const texts=(await eda.sch_PrimitiveText.getAll()).map(t=>label(t,t.getState_Content())).filter(t=>t.text?.trim());
  const owners=new Set([...parts,...flags,...wires].map(o=>o.id));
  const unowned=[];
  for(const [id,labels] of byParent)if(!owners.has(id))unowned.push(...labels);
  return {width,height,lines,rects,parts,flags,texts,wires,unowned,missing};
}

export async function capture(cli,expected={}){
  const target=await cli.requireDocument('schematic',expected);
  await cli.waitConsistent();
  const raw=await cli.exec('return await ('+collect.toString()+')(eda,__CLI__.args,'+visibleText.toString()+','+activeGeometry.toString()+');',180000,target);
  await cli.requireDocument('schematic',target);
  if(!(raw?.width>0&&raw.height>0)||!raw.parts?.length) throw Error('图幅或器件缺测');
  for(const flag of raw.flags) if(!finite([flag.x,flag.y],2)) throw Error('旗标坐标缺测');
  for(const r of raw.rects){
    const [x,y,w,h,angle]=r;
    if(!finite(r,5)||angle%360!==0||w<=0||h<=0) throw Error('矩形框几何缺测或有旋转，请核对原图');
    raw.lines.push(outline([x,y-h,x+w,y]));
  }
  // One logical group can contain several independent polylines. Never connect their ends.
  raw.wires=canvasWires(raw.wires);
  raw.wireFormat='segments-v1';
  for(const line of [...raw.lines,...raw.wires.map(w=>w.line)]) segments(line);
  for(const p of raw.parts){
    const boxes=p.pins.map(q=>q.body).filter(Boolean).map(b=>[b.minX,b.minY,b.maxX,b.maxY]);
    if(!p.ref||!finite(p.at,2)||!boxes.length||!boxes.every(validBox)||
       p.pins.some(q=>!finite([q.x,q.y],2))) throw Error('元件本体、位号或引脚缺测 '+p.id);
    const back=p.at.map(n=>-n);
    p.body=shift(union(boxes),back);
    p.labels=p.labels.map(a=>({text:a.text,box:shift(textBox(a),back)}));
    p.pins=p.pins.map(({body,...q})=>q);
  }
  return {...raw,unit:'10mil',target,server:cli.server,sessionId:cli.session.sessionId,captured:new Date().toISOString(),rectCount:raw.rects.length};
}
