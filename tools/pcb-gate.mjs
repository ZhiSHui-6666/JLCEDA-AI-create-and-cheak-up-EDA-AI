#!/usr/bin/env node
/**
 * check-pcb gate script — PCB 落板五项 + DRC 自动项
 * 用法：node tools/pcb-gate.mjs --stack <层数决策.json> [--widths <规则.json>] [--partial]
 * 退出码：0 = 自动项通过；1 = 自动项失败；2 = 缺测或连接异常
 *
 * 自动项：
 *   1) DRC（Clearance / Connection / Other 分组）
 *   2) 同层 90° 直角（节点两两配对，含 T 型）
 *   3) 非精确 45° 段（|Δx| != |Δy| 的斜段）
 *   4) 线宽匹配项目规则，未登记规则的网络按一致线宽检查
 *   5) 悬空残桩（端点四条件）
 *   6) 过孔/线/网络计数
 */
import {readFileSync, writeFileSync} from '../lib/workspace.mjs';
import {copperReview} from '../lib/pcb-copper.mjs';
import {planReview} from '../lib/copper-plan.mjs';
import {highSpeed} from '../lib/pcb-repair.mjs';
import { snapshot } from './pcb-snapshot.mjs';
import { reviewQuality } from '../lib/pcb-quality.mjs';
import { qualitySummary } from './pcb-quality.mjs';
import { parseArgs } from 'node:util';
import { readLayerFacts,inspectLayers } from '../lib/pcb-layers.mjs';
import {routeEvidence,routeReadiness} from '../lib/pcb-session.mjs';
import { isDeepStrictEqual } from 'node:util';
import { decideStack } from '../lib/pcb-stack.mjs';
import { connect, runMain } from '../lib/eda.mjs';
import { ratlines, drcReport, drcSummary } from '../lib/pcb-checks.mjs';

const CODE_DRC = `
const drc = (${drcReport.toString()})(await eda.pcb_Drc.checkDetailed({includeGroups:true}),${drcSummary.toString()});
const rats = await (${ratlines.toString()})(eda.pcb_Document);
return {...drc, ratlines:rats.total, remainingNets:[...new Set(rats.items.map(item=>item.net))]};
`;

export function straightPadPolygon(source) {
  if (!Array.isArray(source) || source[2] !== "L") return null;
  const points = [];
  for (let index = 0; index < source.length;) {
    if (source[index] === "L") index++;
    const x = source[index++], y = source[index++];
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    points.push({ x, y });
  }
  return points.length >= 3 ? points : null;
}

export function padContains(pad, x, y) {
  if (pad.polygon) {
    let inside = false;
    for (let i = 0, previous = pad.polygon.length - 1; i < pad.polygon.length; previous = i++) {
      const a = pad.polygon[previous], b = pad.polygon[i];
      const vx = b.x - a.x, vy = b.y - a.y;
      const lengthSquared = vx * vx + vy * vy;
      const along = lengthSquared ? Math.max(0, Math.min(1, ((x-a.x)*vx + (y-a.y)*vy) / lengthSquared)) : 0;
      if (Math.hypot(x-a.x-vx*along, y-a.y-vy*along) <= 1) return true;
      if ((a.y > y) !== (b.y > y) && x < a.x + (y-a.y)*vx/vy) inside = !inside;
    }
    return inside;
  }
  const dx = x - pad.x, dy = y - pad.y;
  const angle = -pad.r * Math.PI / 180;
  const localX = dx*Math.cos(angle) - dy*Math.sin(angle);
  const localY = dx*Math.sin(angle) + dy*Math.cos(angle);
  return Math.abs(localX) <= pad.w/2 + 1 && Math.abs(localY) <= pad.h/2 + 1;
}

async function measureGeometry(eda,EPCB_LayerId,straightPadPolygon,padContains){
const lines = (await eda.pcb_PrimitiveLine.getAll()).map(l => ({
  id: String(l.getState_PrimitiveId()), net: l.getState_Net(), L: l.getState_Layer(),
  w: l.getState_LineWidth(), x1: l.getState_StartX(), y1: l.getState_StartY(),
  x2: l.getState_EndX(), y2: l.getState_EndY()
}));
const vias = await eda.pcb_PrimitiveVia.getAll();
const pads = [];
for (const p of await eda.pcb_PrimitivePad.getAll()) {
  const pd = p.getState_Pad() || [];
  const pad = { net: p.getState_Net(), layer: p.getState_Layer(), x: p.getState_X(), y: p.getState_Y(),
    w: Number(pd[1]) || 0, h: Number(pd[2]) || 0, r: p.getState_Rotation() };
  if (pd[0] === "POLYGON" && pad.net) {
    pad.polygon = straightPadPolygon(pd[1]);
    if (!pad.polygon) {
      try {
        pad.polygon = await eda.pcb_MathPolygon.createPolygon(pd[1])?.discretize({ step: 5 });
      } catch {
        throw new Error("当前客户端无法离散化曲线焊盘 " + p.getState_PrimitiveId());
      }
    }
    if (pad.polygon?.length < 3 || !pad.polygon?.every(point => Number.isFinite(point.x) && Number.isFinite(point.y))) {
      throw new Error("多边形焊盘几何无法读回 " + p.getState_PrimitiveId());
    }
  }
  pads.push(pad);
}
const key = (x, y) => Math.round(x) + ',' + Math.round(y);
const rightAngles = [],angleDetails=[];

const nodes = new Map();
lines.forEach((l, i) => {
  for (const [x, y] of [[l.x1, l.y1], [l.x2, l.y2]]) {
    const k = l.net + '|' + l.L + '|' + key(x, y);
    if (!nodes.has(k)) nodes.set(k, []);
    nodes.get(k).push(i);
  }
});
for (const [k, idx] of nodes) {
  if (idx.length < 2) continue;
  const kk = k.split('|').slice(2).join('|');
  const dirs = idx.map(i => {
    const l = lines[i];
    let v = [l.x2 - l.x1, l.y2 - l.y1];
    if (key(l.x2, l.y2) === kk) v = [-v[0], -v[1]];
    const m = Math.hypot(...v);
    return [v[0]/m, v[1]/m];
  });
  for (let a = 0; a < dirs.length; a++) for (let b = a + 1; b < dirs.length; b++) {
    const dot = dirs[a][0]*dirs[b][0] + dirs[a][1]*dirs[b][1];
    if (Math.abs(180 - Math.acos(Math.max(-1, Math.min(1, dot))) * 180 / Math.PI - 90) < 2) {
      const l=lines[idx[a]],m=lines[idx[b]];
      const endpoint=o=>key(o.x1,o.y1)===kk?[o.x1,o.y1]:[o.x2,o.y2];
      const p=endpoint(l),q=endpoint(m);
      const tee=dirs.some(([x,y],i)=>dirs.some(([u,v],j)=>j>i&&x*u+y*v<-.99999));
      const type=Math.hypot(p[0]-q[0],p[1]-q[1])>.0001?'rounding':
        vias.some(v=>v.getState_Net()===l.net&&Math.hypot(v.getState_X()-p[0],v.getState_Y()-p[1])<1.2)?'via':idx.length>2?(tee?'tee':'junction'):'bend';
      angleDetails.push({net:l.net,layer:l.L,at:p,type,lines:[l.id,m.id]});
      rightAngles.push(kk);
    }
  }
}
const non45 = lines.filter(l => {
  const ang = Math.abs(Math.atan2(l.y2 - l.y1, l.x2 - l.x1) * 180 / Math.PI) % 90;
  return Math.min(ang, Math.abs(ang - 45)) > 0.5 && ang > 0.5 && Math.abs(ang - 90) > 0.5;
}).length;
const widths = lines.map(l => ({ net: l.net, layer: l.L, width: l.w }));

const hitPad = (net, layer, x, y) => pads.some(p => {
  if (p.net !== net || (p.layer !== layer && p.layer !== EPCB_LayerId.MULTI)) return false;
  return padContains(p, x, y);
});
const hitVia = (net, x, y) => vias.some(v => v.getState_Net() === net && Math.hypot(v.getState_X() - x, v.getState_Y() - y) < 2);
const onSeg = (x, y, s) => {
  const dx = s.x2 - s.x1, dy = s.y2 - s.y1;
  const L2 = dx*dx + dy*dy;
  let t = L2 ? ((x - s.x1)*dx + (y - s.y1)*dy) / L2 : 0;
  return t > 0.02 && t < 0.98 && Math.hypot(x - (s.x1 + t*dx), y - (s.y1 + t*dy)) < 1.2;
};
const stubs = [];
for (const s of lines) for (const [x, y] of [[s.x1, s.y1], [s.x2, s.y2]]) {
  if (hitPad(s.net, s.L, x, y) || hitVia(s.net, x, y)) continue;
  const others = lines.filter(o => o.id !== s.id && o.L === s.L && o.net === s.net &&
    (onSeg(x, y, o) || Math.hypot(o.x1 - x, o.y1 - y) < 1.2 || Math.hypot(o.x2 - x, o.y2 - y) < 1.2));
  if (!others.length) stubs.push(s.net + '@' + key(x, y));
}
const nets = new Set(lines.map(l => l.net).filter(Boolean));
return {
  lines: lines.length, vias: vias.length, nets: nets.size,
  rightAngles, angleDetails, non45, widths, stubs, pads: pads.length
};
}
const CODE_GEOM = `return await (${measureGeometry.toString()})(eda,EPCB_LayerId,${straightPadPolygon.toString()},${padContains.toString()});`;
export async function snapshotGeometry(board){
  const eda={};
  for(const k of ['Line','Via','Pad']){
    if(!Array.isArray(board[k]))throw Error('快照缺少 '+k);
    eda['pcb_Primitive'+k]={getAll:()=>board[k].map(row=>new Proxy({},{
      get:(_,field)=>()=>field==='getState_PrimitiveId'?row.id:row[field.slice(9)]}))};
  }
  return measureGeometry(eda,{MULTI:12},straightPadPolygon,padContains);
}

const WIDTH_TOLERANCE_MIL = 0.01;

export function assessPcb(drc, geometry, { partial = false, widths = {} } = {}) {
  if (!geometry || !Array.isArray(geometry.widths) || !Number.isInteger(geometry.pads) ||
      ['clearance', 'connection', 'other'].some(key => !Number.isInteger(drc?.[key]) || drc[key] < 0)) {
    throw new Error('PCB 几何或 DRC 数据缺失');
  }
  if (!widths || typeof widths !== 'object' || Array.isArray(widths) ||
      Object.values(widths).some(layers => !layers || typeof layers !== 'object' || Array.isArray(layers) ||
        Object.keys(layers).length === 0 || Object.values(layers).some(value => !Number.isFinite(value) || value <= 0))) {
    throw new Error('线宽意图须为 { 网络名: { 层 ID: 线宽 mil } }');
  }
  const blockers = [...(drc.missing??[])];
  if (!geometry.pads) blockers.push('未获取到 PCB 焊盘');
  if (drc.clearance) blockers.push('DRC 间距: ' + drc.clearance);
  if (drc.other) blockers.push('DRC 其他: ' + drc.other);
  if (!partial && drc.connection) blockers.push('DRC 连接错误: ' + drc.connection);
  if (!partial && drc.ratlines) blockers.push('剩余飞线: ' + drc.ratlines);
  const bends=geometry.angleDetails?.filter(a=>a.type==='bend').length??geometry.rightAngles.length;
  if(bends)blockers.push('直角: '+bends);
  if(geometry.rightAngles.length>bends)blockers.push('分支、过孔或取整近直角待复核: '+(geometry.rightAngles.length-bends));
  if (geometry.non45) blockers.push('非 45° 斜段: ' + geometry.non45);
  if (geometry.stubs.length) blockers.push('疑似悬空残桩: ' + geometry.stubs.length);
  const defaultWidths = new Map();
  for (const { net, layer, width } of geometry.widths) {
    if (!net || !Number.isFinite(width) || width <= 0) {
      blockers.push('导线缺少网络或有效线宽');
      continue;
    }
    if (Object.hasOwn(widths, net)) {
      const rule = widths[net];
      if (!Object.hasOwn(rule, layer) || Math.abs(width - rule[layer]) > WIDTH_TOLERANCE_MIL) {
        blockers.push(net + ' 在层 ' + layer + ' 的实测线宽 ' + width + ' mil 不符合计划');
      }
    } else {
      if (!defaultWidths.has(net)) defaultWidths.set(net, width);
      if (Math.abs(width - defaultWidths.get(net)) > WIDTH_TOLERANCE_MIL) blockers.push(net + ' 线宽变化缺少工程规则');
    }
  }
  return { verdict: blockers.length ? 'FAIL' : partial ? 'PCB-PARTIAL-CHECK-PASS' : 'PCB-AUTO-PASS',
    blockers: [...new Set(blockers)], mode: partial ? 'partial' : 'full', drc };
}

export async function finishBoard(cli,decision,state,target){
  const {savedGate}=await import('../lib/autonomy.mjs');
  const gate=await savedGate('pcb',async()=>{
    await cli.requireDocument('pcb',target);
    return checkBoard(cli,{decision,state:typeof state==='function'?state():state,expected:target});
  },target);
  // A snapshot may also precede a save. Gate evidence does not establish persistence.
  delete gate.saved;
  return gate;
}
export async function checkBoard(cli,{decision,widths={},state,partial=false,expected}={}){
  const target=await cli.requireDocument('pcb',expected);
  const drc=await cli.exec(CODE_DRC);
  const geometry=await cli.exec(CODE_GEOM);
  let board;
  try{board=await snapshot(cli,{assembly:true,expected:target})}
  catch(e){
    await cli.requireDocument('pcb',target);
    board=await cli.exec('return await ('+readLayerFacts.toString()+')(eda);');
    board.assemblyError=e.message;
  }
  await cli.requireDocument('pcb',target);
  if(!board)throw Error('铜层、布线及规则回读缺测');
  board.target=target;
  if(drc.missing?.length&&board.drc?.totalCount===drc.totalCount&&drc.ratlines===board.rats?.total){
    const resolved=drcReport(board.drc,undefined,board);
    if(resolved.grouping==='net'&&drc.connection===resolved.connection&&drc.groupCount===resolved.groupCount)
      Object.assign(drc,resolved);
  }
  const stack=decision?decideStack(decision,board,{partial,project:true}):inspectLayers(board,{}, {partial,project:true});
  const report=assessPcb(drc,geometry,{partial,widths:Object.keys(widths).length?widths:(decision?.widths??{})});
  if(Object.keys(widths).length&&!isDeepStrictEqual(widths,decision?.widths))
    report.blockers.push('--widths 须与同版 stack.widths 完全一致');
  const quality=reviewQuality(board,decision??{},partial);
  const missing=[...(drc.missing??[]),...stack.missing,...quality.missing];
  if(decision&&board.stack?.layers&&board.Pad&&board.Via){
    report.routing=routeReadiness(state,board,decision,{ongoing:true});
    report.blockers.push(...report.routing.issues);
    missing.push(...report.routing.missing);
  }
  if(partial&&decision){
    report.copper=planReview(board,decision);
    report.blockers.push(...report.copper.issues);
    missing.push(...report.copper.missing);
  }
  if(!partial&&decision&&board.stack?.layers&&board.Via&&board.Pad){
    const copper=copperReview(board,decision),speed=highSpeed(board,decision.highSpeed);
    report.copper=copper;report.speed=speed;
    report.blockers.push(...copper.issues,...speed.issues);
    missing.push(...copper.missing,...speed.missing);
    if(board.drc?.totalCount!==drc.totalCount)missing.push('回读期间 DRC 计数变化');
  }
  if(decision?.scope==='new'&&board.copperCount>2&&board.Line?.length){
    const reason=routeEvidence(state,board,decision);
    if(reason)missing.push(reason);
  }
  if(board.assemblyError)missing.push(board.assemblyError);
  for(const [code,n] of Object.entries(qualitySummary(quality).counts))
    report.blockers.push(code+' × '+n);
  if(!decision)missing.push('缺少 --stack 层数决策与现场比对');
  report.blockers.push(...stack.issues);
  if(Array.isArray(board.Line)&&geometry.lines!==board.Line.length)missing.push('回读期间走线数量变化');
  if(report.blockers.length)report.verdict='FAIL';
  else if(missing.length)report.verdict='INCOMPLETE';
  const {widths:measured,...summary}=geometry;
  return {...report,target,sessionId:cli.session.sessionId,server:cli.server,stack,missing,quality,geometry:summary,
    pending:[...quality.pending,...(report.copper?.warnings??[]),...(partial?['仅局部检查，逐网核对剩余连接与飞线']:[]),...stack.warnings,
      '复核铜区与回流连续性，完成 PCB 人工检查及打样审查']};
}

runMain(import.meta.url,async()=>{
  const {values:v}=parseArgs({options:{partial:{type:'boolean'},stack:{type:'string'},state:{type:'string'},widths:{type:'string'},json:{type:'boolean'},out:{type:'string'}}});
  const read=file=>JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''));
  const report=await checkBoard(await connect(),{decision:v.stack?read(v.stack):null,state:v.state?read(v.state):null,
    widths:v.widths?read(v.widths):{},partial:v.partial});
  if(v.out)writeFileSync(v.out,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify(v.out?{verdict:report.verdict,target:report.target,out:v.out,blockers:report.blockers,
    missing:report.missing.slice(0,6),quality:qualitySummary(report.quality)}:report,null,2));
  return report.blockers.length?1:report.missing.length?2:0;
});
