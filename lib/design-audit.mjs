import {journal} from './project-flow.mjs';
import {existsSync,readFileSync} from 'node:fs';
import {workspace} from './workspace.mjs';
const text=x=>typeof x==='string'&&x.trim();
export function projectProfile(store=workspace){
  const scope=store.status(),t=scope?.target;
  if(!t?.board||!t.schematicId)return {};
  const path=store.check('Projects/'+scope.name+'/system-'+t.schematicId+'.json');
  if(!existsSync(path))return {};
  const p=JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,''));
  if(p.projectId!==t.projectId||p.board!==t.board||p.schematicId!==t.schematicId)
    throw Error('SCOPE-BLOCKED 功能定义不属于当前图册');
  return p;
}
// Evaluate the merged project only. A single sheet cannot prove a missing driver.
export function systemReview(pins,profile={},parts={}){
  const byNet=new Map(),issues=[],pending=[],groups=[];
  for(const [pin,name] of Object.entries(pins))if(text(name)){
    if(!byNet.has(name))byNet.set(name,[]);
    byNet.get(name).push(pin);
  }
  const singles=[...byNet].filter(([,v])=>v.length===1).map(([net,[pin]])=>({net,pin}));
  const zynq=profile.family==='zynq7000'||Object.values(parts??{}).some(p=>/^XC7Z/i.test(p.manufacturerId))||
    [...byNet.keys()].some(n=>/DDR.*DQ/i.test(n))&&['PS_CLK','PS_POR_B','PS_SRST_B'].some(n=>byNet.has(n));
  const core=zynq?['PS_CLK','PS_POR_B']:[];
  const optional=zynq?['PS_SRST_B','BOOT_VMODE0','BOOT_VMODE1','PROGRAM_B','INIT_B','DONE']:[];
  for(const role of new Set([...core,...optional,...(profile.required??[])])){
    const net=profile.aliases?.[role]??role,ends=byNet.get(net)??[],refs=new Set(ends.map(x=>x.split('.')[0]));
    const critical=core.includes(role)||profile.required?.includes(role);
    groups.push({role,net,ends,critical});
    if(refs.size<2||critical&&/^(?:[ADP]?GND|VSS|VDD|VCC|\+)/i.test(net)){
      const evidence=profile.dispositions?.[role];
      if(!critical&&text(evidence?.source)&&text(evidence?.reason))continue;
      (critical?issues:pending).push('ROLE_ENDPOINT '+role+' '+net+' '+(ends.join(',')||'未找到，核对别名'));
    }
  }
  for(const [pin,role] of Object.entries(profile.pinRoles??{})){
    if(!text(pins[pin])||pins[pin]!== (profile.aliases?.[role]??role))issues.push('ROLE_PIN '+pin+' '+role);
  }
  const power=[];
  for(const [net,ends] of byNet){
    if(!/^\+\d+V\d*$/i.test(net)&&!profile.rails?.includes(net))continue;
    const caps=[...new Set(ends.filter(p=>/^C\d+\./i.test(p)).map(p=>p.split('.')[0]))]
      .filter(ref=>Object.entries(pins).some(([p,n])=>p.startsWith(ref+'.')&&/^(?:[ADP]?GND|VSS)$/i.test(n)));
    const loads=[...new Set(ends.filter(p=>/^U\d+\./i.test(p)).map(p=>p.split('.')[0]))];
    power.push({net,loads,caps});
    if((zynq||profile.rails?.includes(net))&&loads.length&&!caps.length)pending.push('RAIL_CAP '+net+' 缺同轨对地电容');
  }
  for(const rail of profile.rails??[])if(!byNet.has(rail))issues.push('RAIL_MISSING '+rail);
  if(zynq&&!power.length)pending.push('RAIL_UNKNOWN 核对供电域别名');
  return {status:issues.length?'BLOCKED':pending.length?'REVIEW':'OK',zynq,singles,groups,power,issues,pending};
}

const round=x=>Math.round(x*1000)/1000;
export function sheetContent(sheet,plan,contacts=[]){
  const blocks=[],pending=[];
  for(const b of plan?.blocks??[]){
    if(!Array.isArray(b.box))continue;
    const [l,t,r,d]=b.box,inside=([x,y])=>x>=l&&x<=r&&y>=t&&y<=d;
    if(!(r>l&&d>t))continue;
    const parts=(sheet?.parts??b.parts??[]).filter(p=>p.at&&inside(p.at)),pts=[],nets=new Set();
    let area=0;
    for(const {at:[x,y],body:[a=0,e=0,c=0,f=0]=[]} of parts){
      pts.push([x+a,y+e],[x+c,y+f]);area+=Math.abs((c-a)*(f-e));
    }
    for(const wire of sheet?.wires??[])for(let i=0;i<wire.line?.length-1;i+=2){
      const p=wire.line.slice(i,i+2);
      if(inside(p)){pts.push(p);if(wire.net)nets.add(wire.net)}
    }
    const span=k=>pts.length?Math.max(...pts.map(v=>v[k]))-Math.min(...pts.map(v=>v[k])):0;
    const width=round(span(0)/(r-l)),height=round(span(1)/(d-t));
    const fill=round(area/((r-l)*(d-t)));
    const spread=round(width*height);
    blocks.push({name:b.name,parts:parts.length,width,height,bodyRatio:fill,spread,nets:nets.size});
    if(!parts.length||Math.min(width,height)<.4||spread<.23)pending.push('CONTENT_SPREAD '+b.name+' 比较缩框、并区或调整引脚分组');
  }
  const contactCount=contacts.length;
  if(contactCount)pending.push('READABILITY '+contactCount+' 处文字与线段候选，按实际导出复核');
  return {blocks,pending,contactCount,score:blocks.length?Math.round(100*blocks.reduce((v,b)=>v+Math.min(1,b.spread/.55),0)/blocks.length/(1+contactCount/100)):null};
}
export function pageLinks(pages){
  const nets=new Map(),pending=[];
  for(const [page,pins] of pages.entries())for(const [pin,net] of Object.entries(pins)){
    if(!net||/^(?:[ADP]?GND|VSS|\+|VCC|VDD)/i.test(net))continue;
    if(!nets.has(net))nets.set(net,new Map());
    const index=nets.get(net);
    if(!index.has(page+1))index.set(page+1,[]);
    index.get(page+1).push(pin);
  }
  for(const [net,index] of nets)if(index.size>=3||index.size>1&&[...index.values()].some(v=>v.every(p=>/^R\d+\./.test(p))))
    pending.push({net,pages:[...index.keys()],group:/DQ|DM/i.test(net)?'byte':/CK_[NP]/i.test(net)?'clock':'control/other'});
  return pending;
}

export function pageInventory(sheet){
  const {projectId,documentId}=sheet.target;
  // The collector expands one wire ID to multiple canvas segments. Keep the
  // entire ID as the unit of repair and ignore readback order and direction.
  const grouped=new Map();
  for(const w of sheet.wires){
    if(!grouped.has(w.id))grouped.set(w.id,[]);
    const reverse=[];
    for(let i=w.line.length-2;i>=0;i-=2)reverse.push(w.line[i],w.line[i+1]);
    const path=[w.line,reverse].map(a=>JSON.stringify(a)).sort()[0];
    grouped.get(w.id).push(JSON.stringify([w.net,path]));
  }
  return {projectId,documentId,parts:sheet.parts.map(p=>[p.id,p.ref]),
    wires:[...grouped].map(([id,lines])=>[id,lines.sort()]),flags:sheet.flags.map(f=>[f.id,f.net,f.x,f.y])};
}
export function pageDelta(old,now,allow=[]){
  if(old.projectId!==now.projectId||old.documentId!==now.documentId)throw Error('SCOPE-BLOCKED 清单不属于同页');
  const issues=[],changed={};
  for(const key of ['parts','wires','flags']){
    const before=old[key],after=now[key],index=new Map(after.map(o=>[o[0],JSON.stringify(o)]));
    if(index.size!==after.length||after.some(o=>!o[0]))issues.push('PAGE_ID '+key);
    changed[key]=before.filter(o=>index.get(o[0])!==JSON.stringify(o)).map(o=>o[0]);
    if(before.length>=2&&before.every(o=>!index.has(o[0])))issues.push('PAGE_RESET '+key);
    if(changed[key].some(id=>!allow.includes(id)))issues.push('OUT_OF_SCOPE '+key);
  }
  return {status:issues.length?'BLOCKED':'OK',issues,changed};
}
export async function auditPage(sheet,store=workspace,allow=[]){
  const s=store.status(),t=s?.target;
  if(!t)return {status:'OFFLINE'};
  if(t.kind!=='schematic'||t.documentId!==sheet.target?.documentId||t.projectId!==sheet.target?.projectId||
     sheet.sessionId&&t.sessionId!==sheet.sessionId)throw Error('SCOPE-BLOCKED 复核页面身份');
  const now=pageInventory(sheet);
  return journal(store,'Projects/'+s.name+'/page-inventory-'+t.documentId+'.json',async(old,save)=>{
    const result=pageDelta(old??now,now,allow);
    if(result.status==='OK')save(now);
    return result;
  });
}

// Track checked pages independently of the model's narrative or a single page's PASS.
export function pageQueue(pages,results,active){
  const untouched=pages.filter(id=>!results[id]);
  const repairs=pages.filter(id=>results[id]&&results[id]!=='OK');
  const independent=[...untouched,...repairs].filter(id=>id!==active);
  return {untouched,repairs,independent,canStop:false,
    action:independent.length?'CONTINUE_INDEPENDENT':repairs.length?'REPAIR_LOCAL':'MERGE_VERIFY'};
}
export async function recordPage(sheet,meta,status,store=workspace){
  const s=store.status(),t=s?.target;
  if(!t?.schematicId||t.documentId!==sheet.target?.documentId||t.kind!=='schematic')return;
  const ids=meta.pages.map(p=>p.id);
  return journal(store,'Projects/'+s.name+'/page-progress-'+t.schematicId+'.json',async(old,save)=>{
    if(old&&(old.projectId!==t.projectId||old.board!==t.board))throw Error('SCOPE-BLOCKED 进度属于其他工程');
    const results={...old?.results,[t.documentId]:status};
    const queue=pageQueue(ids,results,t.documentId);
    save({projectId:t.projectId,board:t.board,ids,results,queue});
    return queue;
  });
}
