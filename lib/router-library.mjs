// Read-only module features. No authority over design rules, geometry, budgets or writes.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {checksums} from './specialist-hashes.mjs';

export const domains=Object.freeze({
  schematic:'原理图模块布局',placement:'PCB 器件布局',bga:'BGA 选择性扇出',layers:'多层分层布线',
  bus:'差分对与 DDR 总线',copper:'电源及铺铜',process:'普通通孔与 HDI 工艺',repair:'局部返工及反例'
});
export const modules=Object.freeze({
  'ddr3-dual':'双片 DDR3','ddr3-single':'单片 DDR3','ddr3-shared':'四片 DDR3 共享数据网','ddr3-multi':'多片 DDR3',
  'ddr-power':'存储器供电与端接',plc:'工业控制','current-adc':'电流检测与转换',matrix:'点阵显示',mcu:'微控制器',
  ethernet:'以太网',usb:'USB 接口','video-adapter':'视频转接',video:'视频处理',camera:'摄像与显示接口',
  expansion:'扩展接口','can-rs485':'CAN 与 RS485',storage:'存储卡与切换',lpddr:'低功耗存储器',
  'lpddr-test':'低功耗存储测试','rdimm-test':'寄存式内存测试',pcie:'PCIe 接口',motor:'电机驱动',uart:'串行接口',
  battery:'电池与升降压',wireless:'无线通信',shunt:'分流采样','adc-driver':'转换器驱动与采样',
  'analog-front':'模拟前端','instrument-adc':'仪表放大与采样',adc:'模数转换'
});
export const cautions=Object.freeze({
  UNTESTED_MEMORY:'内存未实测，单列训练与读写验证。',PARTIAL_WIDTH_TEST:'实测宽度小于图中数据宽度，按字节组复核。',
  SHARED_DQ:'按独立数据网及逐网负载计数，不按封装数相乘。',PHY_MODE:'复核收发数据线数量与接口模式。',
  EXTERNAL_ADC:'只覆盖模拟前端，需另核转换器。',PARTIAL_ROUTE:'仅局部有线，不能用于全局分层。',
  UNBOUND_TRACKS:'线段缺少网络绑定，只参考拓扑。',SPECIAL_PROCESS:'含特殊孔型，须核对工艺与实际层跨。',
  NO_SHEET_LINK:'未配对同名原理图，核对源图版本。',LOCAL_DELTA:'同类版本间仅部分网络变化，先圈定受影响的网和出口。'
});

const names=Object.keys(domains);
const gradeOrder=['Q0','Q1','Q2','Q3','Q4'];
const techs=['through','hdi','unknown'];
const reliable=new Set(['bga','bus','layers','copper','process']);
export function openSpecialists(read=key=>readFileSync(new URL('../.dsh/knowledge/specialists/'+key+'.json',import.meta.url))){
  const data={},missing=[];
  for(const key of names){
    try{
      const bytes=read(key).toString('utf8').replace(/\r\n/g,'\n');
      if(createHash('sha256').update(bytes).digest('hex')!==checksums[key])throw Error('integrity');
      const doc=JSON.parse(bytes);
      if(doc.domain!==key||doc.schema!==1||!Array.isArray(doc.cases))throw Error('schema');
      data[key]=doc.cases;
    }catch{missing.push(key);data[key]=[]}
  }
  return {data,missing};
}
let current;
function catalog(){return current??=openSpecialists()}
function matches(row,kind){
  return !kind||row.module===kind||kind==='ddr3'&&row.module.startsWith('ddr3-');
}
function grade(x){return gradeOrder.indexOf(x)}
function inspect(row){
  return {...structuredClone(row),name:modules[row.module],...(row.stats.flags?
    {actions:row.stats.flags.map(k=>cautions[k])}:{})};
}
// Separate interactive browsing from automatic use. Browsing can omit filters.
export function library({domain,module:kind,layers,tech,grade:min='Q0',limit=3,id}={},db=catalog()){
  if(domain!==undefined&&!names.includes(domain)||kind!==undefined&&kind!=='ddr3'&&!Object.hasOwn(modules,kind)||
    layers!==undefined&&(!Number.isInteger(layers)||layers<1)||tech!==undefined&&!techs.includes(tech)||
    grade(min)<0||!Number.isInteger(limit)||limit<1||limit>10)throw Error('LIBRARY_FILTER 核对专项、模块、层数、工艺、等级、条数');
  const result={offline:true,referenceOnly:true,missing:db.missing};
  if(!domain&&!kind&&!id&&!layers&&!tech&&min==='Q0')return {...result,modules,domains,counts:Object.fromEntries(names.map(k=>[k,db.data[k].length]))};
  const hits={};
  for(const k of domain?[domain]:names){
    const rows=db.data[k].filter(r=>matches(r,kind)&&(!id||r.id===id)&&(!layers||r.layers===layers)&&
      (!tech||r.tech===tech)&&grade(r.grade)>=grade(min)).sort((a,b)=>grade(b.grade)-grade(a.grade));
    hits[k]={count:rows.length,items:rows.slice(0,limit).map(inspect)};
  }
  return {...result,hits};
}
function infer(b){
  const found=new Set();
  const nets=b.rats.items.map(r=>String(r.net));
  for(const [pattern,key] of [[/DDR3/i,'ddr3'],[/LPDDR/i,'lpddr'],[/PCIE/i,'pcie'],[/USB/i,'usb'],
    [/RGMII|RMII|ETH_/i,'ethernet'],[/RS485/i,'can-rs485'],[/HDMI|LVDS/i,'video']])
    if(nets.some(n=>pattern.test(n)))found.add(key);
  return found.size===1?[...found][0]:undefined;
}
// Caller has already checked the active stack. A query cannot enable vias or inner layers.
export function advise(b,s,signal,request,db=catalog()){
  const empty=reason=>({status:reason,referenceOnly:true,choices:{},directions:{}});
  if(request===false)return empty('OFF');
  const order=b.stack.layers.filter(v=>v.kind==='copper').map(v=>v.layerId);
  const kind=request?.module??s.routingPlan?.module??infer(b);
  if(!kind||!(kind==='ddr3'||Object.hasOwn(modules,kind)))return empty('NO_MODULE');
  const actual=[s.physicalSpec?.viaTechnology,s.routingPlan?.via?.kind,s.routingPlan?.via?.type]
    .filter(x=>x!=null);
  const tech=actual[0];
  const valid=['through','hdi'].includes(tech)&&actual.every(x=>x===tech)&&
    (!request?.tech||request.tech===tech);
  const floor=request?.grade??'Q0';
  if(grade(floor)<0)return empty('NO_GRADE');
  const choices={},directions={},signals=new Set(signal);
  const orderOK=Array.isArray(s.physicalSpec?.order)&&order.length===s.physicalSpec.order.length&&
    order.every((n,i)=>n===s.physicalSpec.order[i])&&order.length===s.layers;
  const select=r=>matches(r,kind)&&r.layers===order.length&&grade(r.grade)>=grade(floor)&&(!valid||r.tech===tech);
  const flagged=new Map(db.data.repair.map(x=>[x.id,x.stats.flags]));
  let profile;
  const observations={};
  for(const k of names){
    if(reliable.has(k)&&!valid)continue;
    const rows=db.data[k].filter(r=>select(r)&&(!reliable.has(k)||grade(r.grade)>=1));
    rows.sort((a,b)=>Number(flagged.get(a.id)?.includes('PARTIAL_ROUTE')??false)-
      Number(flagged.get(b.id)?.includes('PARTIAL_ROUTE')??false)||grade(b.grade)-grade(a.grade));
    if(rows.length){
      choices[k]=rows[0].id;
      const stats=rows[0].stats;
      if(k==='layers')profile=stats.profile;
      if(k==='bga')observations.shortDirect=[stats.shortDirect,stats.balls];
      if(k==='bus')observations.bus={dq:stats.dq,tracedDQ:stats.tracedDQ,sharedCA:stats.sharedCA,
        tracedCA:stats.tracedCA,multiLoad:stats.multiLoad,pairs:stats.pairs};
      if(k==='copper')observations.zones={ground:stats.ground,supply:stats.supply,reference:stats.reference};
      if(k==='process')observations.vias={...stats};
    }
  }
  if(request?.module&&profile&&orderOK&&kind!=='ddr3'&&profile.length===order.length){
    for(const [i,[share,h,v]] of profile.entries()){
      if(signals.has(order[i])&&share>=5&&Math.abs(h-v)>=10)directions[order[i]]=h>v?'x':'y';
    }
  }
  const warnings=[...new Set(Object.values(choices).flatMap(id=>flagged.get(id)??[]))];
  return {status:!valid?'TECH_UNCONFIRMED':!Object.keys(choices).length?'NO_MATCH':Object.keys(directions).length?'ORDER_HINT':'REFERENCE',
    referenceOnly:true,module:kind,tech:valid?tech:'unknown',layers:order.length,choices,directions,observations,warnings,missing:db.missing};
}
