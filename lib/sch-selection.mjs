// Values are compared with the frozen library record, never inferred from a caption.
import {screenParts} from './part-model.mjs';
import {valueSpec} from './sch-display.mjs';
const valid=v=>typeof v==='string'&&!!v.trim();
const scalar=v=>valid(v)||Number.isFinite(v)||typeof v==='boolean';
const passiveKeys={
  X:/^(?:frequency|频率|标称频率)$/i,
  R:/^(?:resistance|阻值|电阻值|电阻)$/i,
  C:/^(?:capacitance|容值|电容值|电容量|电容)$/i,
  L:/^(?:inductance|感值|电感量|电感值|电感)$/i,
};
const units={
  X:/\d\s*[kmg]?Hz\b/i,
  R:/(?:^|[\s_(,])(?:\d+(?:\.\d+)?\s*(?:[mkgr]?(?:Ω|ohms?|欧姆)|[rkm])|\d+[rkm]\d+)(?:$|[\s_),])/i,
  C:/(?:^|[\s_(,])\d+(?:\.\d+)?\s*[fpnuμµm]?(?:f|法拉)(?:$|[\s_),])/i,
  L:/(?:^|[\s_(,])\d+(?:\.\d+)?\s*[pnuμµm]?(?:h|亨利)(?:$|[\s_),])/i,
};
function checkValue(ref,record,actual,missing){
  const {kind}=valueSpec(record,ref);
  if(!kind)return;
  const props=record.properties??{};
  const recognized=k=>/^(?:value|值|参数值|标称值)$/i.test(k.trim())||passiveKeys[kind].test(k.trim());
  const numeric=v=>Number.isFinite(v)||(valid(v)&&/\d/.test(v)&&!/[％%]|^=\{/.test(v));
  const keys=Object.keys(actual.properties??{}).filter(k=>recognized(k)&&numeric(actual.properties[k]));
  for(const key of keys)if(!Object.hasOwn(props,key))missing.push({ref,field:'未冻结实值 properties.'+key});
  if(record.valueKey!=null&&(!valid(record.valueKey)||!Object.hasOwn(props,record.valueKey)))
    missing.push({ref,field:'valueKey 未对应选型 properties'});
  const frozen=Object.entries(props).some(([k,v])=>numeric(v)&&(recognized(k)||k===record.valueKey));
  if(!frozen&&!(valid(record.name)&&units[kind].test(record.name)))
    missing.push({ref,field:'阻容感或晶振须冻结实值属性或库中含单位的 name'});
}

export function checkSelection(parts,expected,{partial=false}={}){
  const missing=[],issues=[],unbound=[],seen=new Set();
  if(!expected||typeof expected!=='object'||Array.isArray(expected)||!Object.keys(expected).length)
    return {missing:['缺少按位号冻结的 --parts 选型记录'],issues,unbound};
  for(const {ref,selection:actual} of parts){
    seen.add(ref);
    const record=Object.hasOwn(expected,ref)&&expected[ref];
    if(!record||!actual){missing.push({ref,field:record?'现场器件属性':'选型快照'});continue}
    const fields=['libraryUuid','uuid','footprintUuid'];
    if(record.supplierId===null&&valid(record.reason)){
      unbound.push({ref,reason:record.reason});
      if(Object.hasOwn(record,'manufacturerId'))fields.push('manufacturerId');
      if(actual.supplierId)issues.push({ref,field:'supplierId',expected:null,actual:actual.supplierId});
    }else fields.push('supplierId','manufacturerId');
    for(const k of ['supplier','name'])if(Object.hasOwn(record,k))fields.push(k);
    const compare=(field,a,b)=>{
      if(!scalar(a)||!scalar(b))missing.push({ref,field,expected:a,actual:b});
      else if(String(a).trim()!==String(b).trim())issues.push({ref,field,expected:a,actual:b});
    };
    for(const field of fields)compare(field,record[field],actual[field]);
    const props=record.properties;
    if(props!==undefined&&(!props||typeof props!=='object'||Array.isArray(props)))throw Error('选型 properties 应为键值表 '+ref);
    checkValue(ref,record,actual,missing);
    for(const [key,value] of Object.entries(props??{}))compare('properties.'+key,value,actual.properties?.[key]);
  }
  if(!partial)for(const ref of Object.keys(expected))if(!seen.has(ref))missing.push({ref,field:'现场器件'});
  const model=screenParts(Object.fromEntries(Object.entries(expected).filter(([ref])=>seen.has(ref))));
  return {checked:seen.size,missing,issues,unbound,modelSummary:model.summary,modelReview:model.review,modelPending:model.pending,modelRemapped:model.remapped};
}
