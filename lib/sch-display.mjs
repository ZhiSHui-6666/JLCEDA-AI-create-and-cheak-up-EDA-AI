// Compare what a reader can see with the frozen values. A hidden attribute
// still exists in the netlist and is not proof of a printed value.
const clean=v=>String(v??'').trim().replace(/\s+/g,'').replace(/[µμ]/g,'u').replace(/ohms?|欧姆/ig,'Ω');
const keyKinds={R:/^(resistance|阻值|电阻值|电阻)$/i,C:/^(capacitance|容值|电容量|电容值|电容)$/i,
  L:/^(inductance|感值|电感量|电感值|电感)$/i,X:/^(frequency|频率|标称频率)$/i};
const units={R:'Ω',C:'F',L:'H',X:'Hz'};
function canonical(text,kind){
  let v=clean(text).replace(/^.*?[:：=]/,'');
  if(kind==='R')v=v.replace(/^(\d+)([RrKkM])(\d+)$/,'$1.$3$2').replace(/[Rr]$/,'Ω');
  const m=v.match(/^(\d+(?:\.\d+)?|\.\d+)([fpnumkKMG]?)(Ω|[FfHh]|[Hh][Zz])?$/);
  if(!m||m[3]&&m[3].toUpperCase()!==units[kind].toUpperCase())return null;
  const exp={f:-15,p:-12,n:-9,u:-6,m:-3,'':0,k:3,K:3,M:6,G:9};
  return (Number(m[1])*10**exp[m[2]]).toPrecision(12);
}
export function valueSpec(record,ref){
  const props=record?.properties??{};
  const entries=Object.entries(props).filter(([,v])=>/\d/.test(v)&&!/[％%]|^=\{/.test(v));
  const named=entries.find(([k])=>k===record?.valueKey)||entries.find(([k])=>/^(value|标称值|值|参数值)$/i.test(k));
  const type=Object.keys(keyKinds).find(k=>entries.some(([name])=>keyKinds[k].test(name)));
  const val=named?.[1]??record?.name;
  const kind=type??(/Hz$/i.test(clean(val))?'X':/^[XY]\d/i.test(ref)?'X':
    /^(?:R|C|L)(?:\d|[A-Z_]+[0-9_])/i.test(ref)&&!/^LED/i.test(ref)?ref[0].toUpperCase():
    /[fpnuµμm]F$/i.test(clean(val))?'C':/[pnuµμm]H$/i.test(clean(val))?'L':/Ω$/.test(clean(val))?'R':null);
  const prop=entries.find(([k])=>keyKinds[kind]?.test(k));
  return {kind,value:prop?.[1]??val};
}
export function displayAudit(parts,records={},titles=new Map()){
  const issues=[],missing=[];
  for(const p of parts){
    const ref=p.ref.split('#')[0],record=records?.[ref]??p.selection;
    const visible=(p.labels??[]).filter(a=>a.text&&a.box?.length===4&&a.box.every(Number.isFinite)&&
      a.box[2]>a.box[0]&&a.box[3]>a.box[1]).map(a=>String(a.text).trim());
    const matches=v=>v===ref||v.startsWith(ref+'.')&&/^\w+$/.test(v.slice(ref.length+1));
    if(!visible.some(matches))issues.push({ref,code:'DESIGNATOR_HIDDEN'});
    const {kind,value}=valueSpec(record,ref);
    if(kind){
      const number=canonical(value,kind);
      if(!number)missing.push({ref,field:'缺少可对照的标称值或频率',value});
      else if(!visible.some(v=>!matches(v)&&canonical(v,kind)===number))
        issues.push({ref,code:'VALUE_NOT_VISIBLE_OR_WRONG',expected:value,visible});
      if(/^[D]\d/i.test(ref)&&kind==='C')issues.push({ref,code:'CAPACITOR_DESIGNATOR',expected:'C 类位号'});
    }
    if(/^(?:U|IC|MCU|CPU)\d/i.test(ref)){
      const model=clean(record?.manufacturerId);
      if(!model)missing.push({ref,field:'型号缺测'});
      else if(!visible.some(v=>clean(v)===model)&&!titles.get(p.id??p.ref)?.includes(model))
        issues.push({ref,code:'MODEL_NOT_VISIBLE',expected:model});
    }
  }
  return {checked:parts.length,issues,missing};
}
export function sheetDisplay(sheet,records,plan){
  const titles=new Map();
  for(const block of plan?.blocks??[]){
    if(!block.box)continue;
    const [x,y,u,v]=block.box;
    const title=(sheet.texts??[]).find(t=>t.text===block.name&&t.x>=x&&t.x<=u&&t.y>=v-(plan.title??35)&&t.y<=v);
    if(!title)continue;
    for(const p of sheet.parts)if(block.parts.some(q=>q.id?q.id===p.id:q.ref===p.ref)&&
      p.at[0]>=x&&p.at[0]<=u&&p.at[1]>=y&&p.at[1]<=v)titles.set(p.id??p.ref,clean(title.text));
  }
  return displayAudit(sheet.parts,records,titles);
}
