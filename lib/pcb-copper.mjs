import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';

import {planReview} from './copper-plan.mjs';
import {bindEvidence} from './pcb-quality.mjs';

const text=x=>typeof x==='string'&&x.trim();
export function copperReview(b,stack,archive=b.assembly?.data?.gerber){
  const {issues,missing,warnings,checks}=planReview(b,stack,'final'),results=[];
  const order=(b.stack?.layers??[]).filter(l=>l.kind==='copper').map(l=>l.layerId);
  const plans=Array.isArray(stack.copperPlan)?stack.copperPlan.filter(p=>p&&typeof p==='object'):[];
  const requests=[],wanted=new Set([...plans.map(r=>r.layer),
    ...order.filter(id=>b.layerList?.some(l=>l.id===id&&l.type==='PLANE'))]);
  const probesFor=id=>[...(b.Via??[]).filter(v=>v.ViaType===0),
    ...(b.Pad??[]).filter(p=>p.Layer===id||p.Layer===12&&p.Metallization!==false)];
  if(b.Via?.some(v=>v.ViaType!==0))missing.push('盲埋孔或孔跨层缺测，需要 CAM 核验');
  const bound=archive&&b.assembly?.data&&bindEvidence(b,b.assembly.data);
  if(archive&&(!bound||archive!==bound.data.gerber||bound.digest!==b.assembly.digest||bound.key!==b.assembly.key))
    missing.push('STALE 非同版装配快照 Gerber，仅供离线诊断');
  for(const layer of wanted){
    const index=order.indexOf(layer);
    if(index<0){issues.push('铜区层未启用 '+layer);continue}
    requests.push({layer,checks:checks.filter(c=>c.layer===layer),ext:layer===1?'.GTL':layer===2?'.GBL':'.G'+index,
      probes:probesFor(layer).map(({id,X,Y})=>({id,X,Y}))});
  }
  let measured={};
  if(requests.length){
    if(order[0]!==1||order.at(-1)!==2)missing.push('物理堆叠顺序缺测');
    else if(!archive)missing.push('需同版 Gerber 复核各铜区');
    else{
      const proc=spawnSync(process.env.CLI_EDA_PYTHON||'python',['-I','-B','-X','utf8',
        fileURLToPath(new URL('pcb_copper.py',import.meta.url))],{input:JSON.stringify({archive,requests}),encoding:'utf8',timeout:45000,maxBuffer:8388608});
      if(proc.status!==0)missing.push('Gerber 解析缺测 '+(proc.error?.message??proc.stderr?.slice(-120)));
      else measured=JSON.parse(proc.stdout);
    }
  }
  for(const r of requests){
    const m=measured[r.layer];
    if(!m||m.missing)missing.push('铜层 '+r.layer+' '+(m?.missing??'未读回'));
    else if(!m.regions)issues.push('未发现成面铜区 '+r.layer+' 闪绘数 '+m.flashes);
    if(m?.floatingRegions)issues.push('ISLAND 层 '+r.layer+' 有 '+m.floatingRegions+' 个无锚实心区');
    if(m?.regions&&m.checked!==r.checks.length)missing.push('层 '+r.layer+' 保宽或参考检查不全');
    for(const i of m?.failed??[]){
      const c=r.checks[i];
      issues.push(c.code+' '+c.name+' 未全程覆盖 '+c.width.toFixed(3)+' mm');
    }
  }
  for(const p of plans){
    const {net,layer,role,anchors}=p,key=net+'@'+layer;
    if(!text(net)||!['power','reference','thermal','switch','sensitive'].includes(role)||!text(p.evidence)||
       !Array.isArray(anchors)||!anchors.length){missing.push(key+' 需网络、用途、手册依据和锚点');continue}
    if([p.minMm2,p.maxMm2].some(v=>v!=null&&(!Number.isFinite(v)||v<=0))||p.minMm2>p.maxMm2)
      issues.push(key+' 面积上下限无效');
    if(role==='switch'||/(^|_)(SW\d*|LX|PH)(_|$)/i.test(net)){
      if(role!=='switch'||!(Number.isFinite(p.maxMm2)&&p.maxMm2>0))issues.push(key+' 开关节点必须限面积');
    }
    if(/(^|_)(V?FB\d*|COMP|VREF|REFIN|VOSNS|SENSE)(_|$)/i.test(net)&&!text(p.sensitiveReview))
      issues.push(key+' 敏感节点需独立评审');
    if(role==='thermal'&&(!text(p.pad)||!anchors.includes(p.pad)||!b.Pad?.some(a=>a.id===p.pad&&a.Net===net)||
      !text(p.process)))missing.push(key+' 缺热焊盘网络或开窗及孔工艺');
    if(['power','thermal'].includes(role)&&!(Number.isFinite(p.minMm2)&&p.minMm2>0))missing.push(key+' 缺载流或散热面积依据');
    if(p.sense){
      const pin=b.Pad?.find(a=>a.id===p.sense);
      if(!pin||pin.Net!==net||!text(p.senseEvidence)||anchors.includes(p.sense))
        issues.push(key+' 独立采样点与载流锚点必须分开，需单独引线证据');
    }
    const probes=probesFor(layer),m=measured[layer];
    if(anchors.some(id=>!probes.some(a=>a.id===id&&a.Net===net)))issues.push(key+' 锚点网络或所在层错误');
    if(!m?.hits)continue;
    const component=m.hits[anchors[0]],area=m.components[component];
    if(!Number.isFinite(area)||anchors.some(id=>m.hits[id]!==component)){issues.push('DISCONNECTED '+key+' 锚点未落入同一连通区');continue}
    const connected=probes.filter(v=>m.hits[v.id]===component);
    if(!m.regionComponents?.includes(component))issues.push(key+' 锚点所在连通区缺少实心区域证据');
    if(connected.some(v=>v.Net!==net))issues.push(key+' 主铜区命中异网孔或焊盘中心');
    if(role==='reference'&&probes.some(v=>v.Net===net&&m.hits[v.id]!==component))
      issues.push(key+' 同网孔或焊盘不在主参考区，核实孔跨层');
    if(area<p.minMm2||area>p.maxMm2)issues.push((role==='switch'?'SW_AREA ':'AREA ')+key+' 铜面积超出项目范围');
    results.push({net,layer,role,areaMm2:area,contacts:connected.length});
  }
  const layers=Object.entries(measured).map(([id,{hits,components,regionComponents,...m}])=>({layer:Number(id),...m,
    largestMm2:components?Math.max(0,...Object.values(components)):undefined}));
  return {issues,missing,warnings,results,layers,sha256:archive?createHash('sha256').update(Buffer.from(archive,'base64')).digest('hex'):undefined,
    limits:'支持绝对坐标毫米 Gerber 子集。按中心与扫描线估算，未扣钻孔。只检登记的保宽走廊和参考投影。热、压降、实际孔跨层、局部电流分布及采样仍须复核。'};
}
