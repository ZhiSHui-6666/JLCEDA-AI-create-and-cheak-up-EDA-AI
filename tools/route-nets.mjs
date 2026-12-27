#!/usr/bin/env node
/**
 * route-nets.mjs — 同区信号先走实体线，电源与地允许端点旗标（官方 CLI / Source API）
 *
 * 实测机制（docs/WIRING-HANDOFF.md）：
 *   1. sch_SourcePrimitiveWire.add 每次创建一个独立导线组，组间端点重合也**不连通**
 *      → 一个簇的全部引脚必须写进同一次 add 的折线
 *   2. 只有「折线顶点 = 引脚连接点」才连通；导线从引脚上穿过不连通
 *   3. 网络符号压在**本组导线端点**上才给这一组命名；同名旗标跨距离逻辑合并
 *
 * 本地信号用一个带名导线组。分支显式拆段，电源与地才可使用逐脚旗标。
 */
import {visibleText,activeGeometry} from '../lib/sch-capture.mjs';
import { connect, runMain } from '../lib/eda.mjs';
import { CREATE_BATCH_SIZE, FLAG_GAP } from '../lib/rules.mjs';
import { frameIssues, touches, segments, outline, overlap, textBox, inside } from '../lib/sch-visual.mjs';
import { constraints, contentBox, frameLimits, inset, sameFrame, verifyIdentity } from '../lib/sch-zones.mjs';
import { localTree, signalOrder } from '../lib/sch-local-router.mjs';
import { isRail, auditFlow, paths } from '../lib/sch-flow.mjs';
import { canvasWires,uniqueBranches } from '../lib/sch-wire-check.mjs';
import { hits } from '../lib/sch-geometry.mjs';
import { expectedLayout } from '../lib/sch-layout.mjs';
import {savedGate} from '../lib/autonomy.mjs';
import {readFileSync} from '../lib/workspace.mjs';
import { comparePage,compareNetlist, readIntent, readNetlist } from './sch-net-verify.mjs';

const LEAD = 20;       // 引脚引出长度
const RISER = 40;      // 旗标立管
const OK = 2.5;
const r2 = (v) => Math.round(v / 5) * 5;

const isVert = (s) => s[0] === s[2] && s[1] !== s[3];
const isHorz = (s) => s[1] === s[3] && s[0] !== s[2];
function segsOf(pts) {
  const out = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    if (Math.abs(a[0] - b[0]) < OK && Math.abs(a[1] - b[1]) < OK) continue;
    out.push([a[0], a[1], b[0], b[1]]);
  }
  return out;
}
function overlapCollinear(a, b) {
  if (isVert(a) && isVert(b)) {
    if (a[0] !== b[0]) return false;
    return Math.min(a[1], a[3]) < Math.max(b[1], b[3]) && Math.min(b[1], b[3]) < Math.max(a[1], a[3]);
  }
  if (isHorz(a) && isHorz(b)) {
    if (a[1] !== b[1]) return false;
    return Math.min(a[0], a[2]) < Math.max(b[0], b[2]) && Math.min(b[0], b[2]) < Math.max(a[0], a[2]);
  }
  return false;
}
function pointOnSeg(px, py, s) {
  if (isVert(s)) return Math.abs(px - s[0]) < OK && py > Math.min(s[1], s[3]) - OK && py < Math.max(s[1], s[3]) + OK;
  if (isHorz(s)) return Math.abs(py - s[1]) < OK && px > Math.min(s[0], s[2]) - OK && px < Math.max(s[0], s[2]) + OK;
  return false;
}
// 与 sch-lint 同口径：含端点（跨组任何接触都算）
function pointOnSegStrict(px, py, s) {
  if (isVert(s)) return Math.abs(px - s[0]) < OK && py >= Math.min(s[1], s[3]) - OK && py <= Math.max(s[1], s[3]) + OK;
  if (isHorz(s)) return Math.abs(py - s[1]) < OK && px >= Math.min(s[0], s[2]) - OK && px <= Math.max(s[0], s[2]) + OK;
  return false;
}
function segHitsBox(s, bb) {
  const x1 = Math.min(s[0], s[2]), x2 = Math.max(s[0], s[2]);
  const y1 = Math.min(s[1], s[3]), y2 = Math.max(s[1], s[3]);
  if (isVert(s)) return s[0] > bb.x1 + 2 && s[0] < bb.x2 - 2 && y1 < bb.y2 - 2 && bb.y1 + 2 < y2;
  if (isHorz(s)) return s[1] > bb.y1 + 2 && s[1] < bb.y2 - 2 && x1 < bb.x2 - 2 && bb.x1 + 2 < x2;
  return true;
}
function distToBox(px, py, bb) {
  const dx = Math.max(bb.x1 - px, 0, px - bb.x2);
  const dy = Math.max(bb.y1 - py, 0, py - bb.y2);
  return Math.hypot(dx, dy);
}

function clusterPins(pins, thr) {
  const parent = pins.map((_, i) => i);
  const find = (a) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  for (let i = 0; i < pins.length; i++) for (let j = i + 1; j < pins.length; j++) {
    if (Math.hypot(pins[i].x - pins[j].x, pins[i].y - pins[j].y) <= thr) {
      const ra = find(i), rb = find(j); if (ra !== rb) parent[ra] = rb;
    }
  }
  const g = new Map();
  for (let i = 0; i < pins.length; i++) { const k = find(i); (g.get(k) || g.set(k, []).get(k)).push(pins[i]); }
  return [...g.values()];
}

/**
 * 菊花链：把簇内引脚排序后用「直线 / L」依次穿过，整簇仍是一条折线。
 * 相对「干线+支线来回」的好处：支线不再原路退回，2 脚网络退化成纯 L（零 junction 红点），
 * 多脚网络只在被穿过的中间脚各留 1 个点，拐点不再打点。
 */
function buildChain(net, pins, c, order, elbowPref, lead) {
  const isGnd = net === 'GND';
  const rd = isGnd ? -1 : 1;
  const sorted = [...pins].sort(order);
  const pts = [];
  const push = (x, y) => {
    const last = pts[pts.length - 1];
    if (last && Math.abs(last[0] - x) < OK && Math.abs(last[1] - y) < OK) return;
    pts.push([x, y]);
  };
  // 起点：从第一脚引出 LEAD，再立 RISER 挂旗标
  const p0 = sorted[0];
  const d0 = p0.s === 'left' ? -1 : p0.s === 'right' ? 1 : 0;
  const leadPt = d0 !== 0 ? [p0.x + d0 * lead, p0.y] : [p0.x, p0.y + (p0.s === 'top' ? lead : -lead)];
  const flagPt = [leadPt[0], leadPt[1] + rd * RISER];
  push(flagPt[0], flagPt[1]);
  push(leadPt[0], leadPt[1]);
  push(p0.x, p0.y);
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1], b = sorted[i];
    if (Math.abs(a.x - b.x) < OK) { push(b.x, b.y); continue; }             // 同列：直连
    if (Math.abs(a.y - b.y) < OK) { push(b.x, b.y); continue; }             // 同行：直连
    // 异行异列：两种拐法择优
    const cand = elbowPref === 'x' ? [[b.x, a.y], [b.x, b.y]] : [[a.x, b.y], [b.x, b.y]];
    for (const q of cand) push(q[0], q[1]);
  }
  const segs = segsOf(pts);
  let hard = 0, bodyCross = 0, foreignBody = 0, len = 0;
  for (const s of segs) {
    len += Math.abs(s[2] - s[0]) + Math.abs(s[3] - s[1]);
    for (const e of c.usedSegs) {
      if (overlapCollinear(s, e)) { hard += 5; continue; }
      for (const q of [[s[0], s[1]], [s[2], s[3]]]) if (pointOnSegStrict(q[0], q[1], e)) { hard += 4; break; }
      for (const q of [[e[0], e[1]], [e[2], e[3]]]) if (pointOnSegStrict(q[0], q[1], s)) { hard += 4; break; }
    }
    for (const b of c.bodies) { if (segHitsBox(s, b.bb)) { if (c.ownDes.has(b.des)) bodyCross += 1; else foreignBody += 4; } }
    for (const q of c.others) {
      if (pointOnSegStrict(q.x, q.y, s)) {
        const atEnd = sorted.some(x => Math.abs(x.x - q.x) < OK && Math.abs(x.y - q.y) < OK);
        if (!atEnd) hard += 9;
      }
    }
  }
  let flagPen = 0;
  for (const f of c.flags) { const d = Math.hypot(flagPt[0] - f.x, flagPt[1] - f.y); if (d < FLAG_GAP) flagPen += Math.round((FLAG_GAP - d) * 20); }
  for (const b of c.bodies) if (!c.ownDes.has(b.des) && distToBox(flagPt[0], flagPt[1], b.bb) < 6) flagPen += 30;
  const bd = c.bounds;
  let oob = 0, flagOob = 0;
  for (const q of pts) if (q[0] < bd.x1 || q[0] > bd.x2 || q[1] < bd.y1 || q[1] > bd.y2) oob++;
  if (flagPt[0] < bd.x1 || flagPt[0] > bd.x2 || flagPt[1] > bd.y2 - 15 || flagPt[1] < bd.y1 + 8) flagOob = 1;
  const cost = hard * 100 + flagPen + oob * 400 + flagOob * 900 + bodyCross * 5 + foreignBody * 120 + len * 0.02;
  return { net, mode: 'chain', pins: sorted.map(x => x.des + '.' + x.n), pts, segs, flag: { x: flagPt[0], y: flagPt[1], type: isGnd ? 'Ground' : 'Power' }, cost: Math.round(cost * 10) / 10, hard, bodyCross, foreignBody, flagPen, len, oob, flagOob };
}

/**
 * 每脚一短线（perpin）：每个引脚一条**单段**直线到旗标，无线段转折、无回路。
 * 打点规则下：该点 1 条线段 + 1 引脚 → 不满足「≥2 条」→ **零 junction 红点**。
 * 代价：旗标数 = 引脚数，密集引脚需要错列避免旗标过近。
 */
function planPerPin(net, pins, c) {
  const isGnd = net === 'GND';
  const out = [];
  const mine = [];
  for (const p of pins) {
    const d = p.s === 'left' ? [-1, 0] : p.s === 'right' ? [1, 0] : p.s === 'top' ? [0, 1] : [0, -1];
    const lv = (c.level ? c.level(p) : 0);
    let best = null;
    for (const L0 of [15, 20 + 25 * lv, 20 + 25 * ((lv + 1) % 3), 20 + 25 * ((lv + 2) % 3), 95 + 25 * lv, 120]) {
      const L = L0;
      const ex = p.x + d[0] * L, ey = p.y + d[1] * L;
      const seg = [p.x, p.y, ex, ey];
      let hard = 0;
      if(!c.permitted(seg)||c.edges.some(edge=>touches(edge,seg))) hard+=300;
      if(!c.permittedLabel(textBox({text:net,x:ex,y:ey})))hard+=80;
      if(c.flags.concat(mine).some(f=>overlap(f.box,textBox({text:net,x:ex,y:ey})))) hard+=80;
      for (const e of c.usedSegs) {
        if (overlapCollinear(seg, e)) { hard += 5; continue; }
        for (const q of [[seg[0], seg[1]], [seg[2], seg[3]]]) if (pointOnSegStrict(q[0], q[1], e)) hard += 4;
        for (const q of [[e[0], e[1]], [e[2], e[3]]]) if (pointOnSegStrict(q[0], q[1], seg)) hard += 4;
      }
      for (const b of c.bodies) if (segHitsBox(seg, b.bb)) hard += c.ownDes.has(b.des) ? 2 : 20;
      for (const q of c.others) if (pointOnSegStrict(q.x, q.y, seg)) hard += 9;
      if (ex < c.bounds.x1 || ex > c.bounds.x2 || ey < c.bounds.y1 || ey > c.bounds.y2) hard += 60;
      for (const f of c.flags.concat(mine)) { const dd = Math.hypot(ex - f.x, ey - f.y); if (dd < FLAG_GAP) hard += 260; }
      const cost = hard * 100 + L * 0.1;
      if (!best || cost < best.cost) best = { cost, ex, ey, hard };
    }
    out.push({ net, mode: 'perpin', pin: p.des + '.' + p.n, pts: [[best.ex, best.ey], [p.x, p.y]], segs: [[p.x, p.y, best.ex, best.ey]],
      // 四向网名朝向（可按需整体对调）：right/left/top/bottom
      // Ground 符号在 rot=0 时朝下（Power 朝上），同一侧要再补 180° 才与 Power 同向读
      flag: { x: best.ex, y: best.ey, type: isGnd ? 'Ground' : 'Power', _m: (mine.push({ x: best.ex, y: best.ey, box:textBox({text:net,x:best.ex,y:best.ey}) }), 0),
        // 实测最终规则：Power 用 rotMap + 上下补 180；GND 在此基础上四向再补 180（符号本身朝下）
        rot: ((((c.rotMap || { right: 270, left: 90, top: 180, bottom: 0 })[p.s] || 0) + ((p.s === 'top' || p.s === 'bottom') ? 180 : 0) + (isGnd ? 180 : 0)) % 360) }, hard: best.hard, cost: best.cost });
  }
  return out;
}

/** 生成一个簇的候选方案 */
function buildCandidate(net, pins, c, mode, spineC, riserSide, lead) {
  const branches = [];
  for (const p of pins) {
    const hx = p.s === 'left' ? -1 : p.s === 'right' ? 1 : 0;   // 引脚水平引出方向
    const vy = p.s === 'top' ? 1 : p.s === 'bottom' ? -1 : 0;   // 引脚竖直引出方向
    if (mode === 'h') {
      if (hx !== 0) { const lx = p.x + hx * lead; branches.push({ p, conn: lx, pts: [[lx, spineC], [lx, p.y], [p.x, p.y], [lx, p.y]] }); }
      else branches.push({ p, conn: p.x, pts: [[p.x, spineC], [p.x, p.y]] });
    } else {
      if (vy !== 0) { const ly = p.y + vy * lead; branches.push({ p, conn: ly, pts: [[spineC, ly], [p.x, ly], [p.x, p.y], [p.x, ly]] }); }
      else branches.push({ p, conn: p.y, pts: [[spineC, p.y], [p.x, p.y]] });
    }
  }
  branches.sort((a, b) => a.conn - b.conn);
  const lo = branches[0].conn, hi = branches[branches.length - 1].conn;
  const riserAt = riserSide < 0 ? lo : hi;
  const isGnd = net === 'GND';
  const rd = isGnd ? -1 : 1;                       // GND 立管朝下，其余朝上
  const flag = mode === 'h' ? { x: riserAt, y: spineC + rd * RISER } : { x: spineC + rd * RISER, y: riserAt };
  const spinePt = mode === 'h' ? [riserAt, spineC] : [spineC, riserAt];
  const raw = [[flag.x, flag.y], spinePt];
  for (const b of branches) { for (const q of b.pts) raw.push(q); raw.push(mode === 'h' ? [b.conn, spineC] : [spineC, b.conn]); }
  const pts = [];
  for (const q of raw) { const last = pts[pts.length - 1]; if (!last || Math.abs(last[0] - q[0]) > OK || Math.abs(last[1] - q[1]) > OK) pts.push(q); }
  const spineSeg = mode === 'h' ? [lo, spineC, hi, spineC] : [spineC, lo, spineC, hi];
  const segs = segsOf(pts).concat(Math.abs(hi - lo) < OK ? [] : [spineSeg]);
  let hard = 0, bodyCross = 0, foreignBody = 0, len = 0;
  for (const s of segs) {
    len += Math.abs(s[2] - s[0]) + Math.abs(s[3] - s[1]);
    for (const e of c.usedSegs) {
      if (overlapCollinear(s, e)) { hard += 5; continue; }
      // 跨组端点压线（sch-lint 判为「端点误连」）也要避开
      for (const q of [[s[0], s[1]], [s[2], s[3]]]) if (pointOnSegStrict(q[0], q[1], e)) { hard += 4; break; }
      for (const q of [[e[0], e[1]], [e[2], e[3]]]) if (pointOnSegStrict(q[0], q[1], s)) { hard += 4; break; }
    }
    for (const b of c.bodies) { if (segHitsBox(s, b.bb)) { if (c.ownDes.has(b.des)) bodyCross += 1; else foreignBody += 4; } }
    for (const q of c.others) {
      if (pointOnSeg(q.x, q.y, s)) {
        const atEnd = branches.some(b => Math.abs(b.p.x - q.x) < OK && Math.abs(b.p.y - q.y) < OK);
        if (!atEnd) hard += 2;
      }
    }
    // 旗标点压在本组线段上不算问题；压异网线段交给全局体检
  }
  // 旗标体检
  let flagPen = 0;
  for (const f of c.flags) { const d = Math.hypot(flag.x - f.x, flag.y - f.y); if (d < FLAG_GAP) flagPen += Math.round((FLAG_GAP - d) * 20); }
  for (const b of c.bodies) if (distToBox(flag.x, flag.y, b.bb) < 6 && !c.ownDes.has(b.des)) flagPen += 30;
  // 图框边界：出框会触发 DRC OBJECTOUTSIDESHEET（error 级）
  const bd = c.bounds;
  let oob = 0;
  for (const q of pts) if (q[0] < bd.x1 || q[0] > bd.x2 || q[1] < bd.y1 || q[1] > bd.y2) oob++;
  let flagOob = 0;
  if (flag.x < bd.x1 || flag.x > bd.x2 || flag.y > bd.y2 - 15 || flag.y < bd.y1 + 8) flagOob = 1;
  const cost = hard * 100 + flagPen + oob * 400 + flagOob * 900 + bodyCross * 5 + foreignBody * 120 + len * 0.02;
  return { net, mode, pins: pins.map(p => p.des + '.' + p.n), pts, segs, flag: { x: flag.x, y: flag.y, type: isGnd ? 'Ground' : 'Power' }, cost: Math.round(cost * 10) / 10, hard, bodyCross, foreignBody, flagPen, len, oob, flagOob };
}

const readObjects = `
const wires = (await eda.sch_PrimitiveWire.getAll()).map(item => ({
  id: item.getState_PrimitiveId(), line: item.getState_Line(), net: item.getState_Net(), locked:item.getState_PrimitiveLock?.(),
}));
const flags = (await eda.sch_PrimitiveComponent.getAll(undefined, false))
  .filter(item => String(item.getState_ComponentType()) === "netflag")
  .map(item => ({ id: item.getState_PrimitiveId(), net: item.getState_Net(), x: item.getState_X(), y: item.getState_Y() }));
return { wires, flags };`;

export const READ_GEOMETRY = `
const visibleText=(${visibleText.toString()}),activeGeometry=(${activeGeometry.toString()});
const target = __CLI__.args;
const page = await eda.dmt_Schematic.getCurrentSchematicPageInfo();
if (!page || page.uuid !== target.documentId) throw new Error("活动原理图页已变化");
const pages = await eda.dmt_Schematic.getAllSchematicPagesInfo();
if (!Array.isArray(pages) || pages.filter(p=>p.uuid===page.uuid).length!==1 ||
    pages.length>1&&(!page.parentSchematicUuid||pages.some(p=>!p.parentSchematicUuid)))
  throw new Error("当前页与所属图册清单不完整");
const siblings=pages.filter(p=>p.parentSchematicUuid===page.parentSchematicUuid);
if(!siblings.some(p=>p.uuid===page.uuid)||siblings.some(p=>!p.uuid)||
    new Set(siblings.map(p=>p.uuid)).size!==siblings.length||
    siblings.filter(p=>page.name&&p.name===page.name).length>1)
  throw new Error("当前页归属或名称不唯一");
const width = Number(page.titleBlockData?.Width?.value);
const height = Number(page.titleBlockData?.Height?.value);
if (!(width > 24 && height > 35)) throw new Error("无法读取图幅");
const parts = [], instances = new Map();
for (const item of await eda.sch_PrimitiveComponent.getAll(undefined, false)) {
  if (String(item.getState_ComponentType()) !== "part") continue;
  const result = await eda.sch_SourcePin.getGeometry({
    projectId: target.projectId, schematicName: target.schematicName, pageName: target.pageName,
    primitiveId: item.getState_PrimitiveId(),
  });
  const des = item.getState_Designator();
  if (!result?.ok || !Array.isArray(result.value) || !result.value.length) throw new Error("缺少器件几何: " + des);
  instances.set(item.getState_PrimitiveId(),item);
  const geometry=await activeGeometry(item,result.value);
  const pins = geometry.map(pin => ({
    n: pin.pinNumber, x: pin.x, y: pin.y, s: pin.side,
  }));
  const boxes = geometry.map(pin => pin.bodyBBox).filter(Boolean);
  if (!boxes.length) throw new Error("缺少器件本体范围: " + des);
  const bb = { x1: Math.min(...boxes.map(b => b.minX)), y1: Math.min(...boxes.map(b => b.minY)),
    x2: Math.max(...boxes.map(b => b.maxX)), y2: Math.max(...boxes.map(b => b.maxY)) };
  parts.push({ id:item.getState_PrimitiveId(), des, pins, bb });
}
const annotations=[];
for(const a of await eda.sch_PrimitiveAttribute.getAll()){
  if(!parts.some(p=>p.id===a.getState_ParentPrimitiveId())||(!a.getState_ValueVisible()&&!a.getState_KeyVisible())) continue;
  const text=visibleText(a,instances.get(a.getState_ParentPrimitiveId()));
  if(!text||text.startsWith('={')||a.getState_X()==null||a.getState_Y()==null)throw Error('器件可见属性缺测');
  annotations.push({text,x:a.getState_X(),y:a.getState_Y(),size:a.getState_FontSize()||12,angle:a.getState_Rotation()||0,align:a.getState_AlignMode()||5});
}
return { parts, width, height, annotations,pageIds:siblings.map(p=>p.uuid).sort(),
  ...await (async () => { PAYLOAD })(),
  polys: (await eda.sch_PrimitivePolygon.getAll()).map(item => item.getState_Line()),
  rects: (await eda.sch_PrimitiveRectangle.getAll()).map(r=>[r.getState_TopLeftX(),r.getState_TopLeftY(),
    r.getState_Width(),r.getState_Height(),r.getState_Rotation()]),
};`.replace('PAYLOAD', readObjects);

export async function main(opts = {}) {
  const intent = readIntent(opts.intentPath);
  const cli = opts.cli ?? await connect({ sessionId: opts.sessionId });
  const target = await cli.requireDocument('schematic', opts);
  const sourceAddress = { projectId: target.projectId, schematicName: target.schematicName, pageName: target.pageName };
  await cli.waitConsistent();
  const geo = await cli.exec(READ_GEOMETRY, 180000, target);
  if (!geo?.parts?.length || !(geo.width > 24 && geo.height > 35)) throw new Error('原理图几何或图幅缺失');
  const bounds = { x1: 12, y1: 12, x2: geo.width - 12, y2: geo.height - 18 };
  const log = [];

  // 分区框
  const boxes = [];
  const frames = [...(geo.polys||[])];
  for(const [x,y,w,h,angle] of geo.rects??[]){
    if(angle%360!==0||!(w>0&&h>0)) throw Error('分区矩形几何缺测或有旋转');
    frames.push(outline([x,y-h,x+w,y]));
  }
  const edges=frames.flatMap(segments);
  const plan=opts.layout?expectedLayout(opts.layout):null;
  verifyIdentity({target},plan);
  const multi=geo.pageIds?.length>1;
  if(multi&&!geo.pageIds.includes(target.documentId))throw Error('当前页未在同图册中');
  if(multi&&opts.dryRun===false&&!plan?.origin?.target)
    throw Error('多页写入先用当前页 capture --draft 生成含 origin.target 的方案，保留本页身份');
  const limits=constraints(plan??{area:[0,0,geo.width,geo.height]});
  const r=limits.clearance;
  const zones=frameIssues(frames,[],[]).boxes;
  const permitted=([a,b,c,d])=>!zones.length||zones.some(box=>inside(
    [Math.min(a,c),Math.min(b,d),Math.max(a,c),Math.max(b,d)],inset(contentBox(box,limits.title),r.wire)));
  const permittedLabel=label=>!zones.length||zones.some(box=>inside(label,inset(contentBox(box,limits.title),r.label)));
  if(plan){
    if(!inside(plan.area,[0,0,geo.width,geo.height]))log.push('版式超出实际图幅');
    if(zones.length!==plan.blocks.length||plan.blocks.some(b=>!zones.some(q=>sameFrame(q,b.box))))
      log.push('现场分区与版式不符');
    for(const b of plan.blocks)for(const p of b.parts){
      if(geo.parts.filter(q=>q.des===p.ref).length!==1){log.push('位号匹配不唯一，请按子部件在编辑器定点处理 '+p.ref);continue}
      const current=geo.parts.find(q=>q.des===p.ref);
      if(!current?.bb||(p.id&&p.id!==current.id)||!inside([current.bb.x1,current.bb.y1,current.bb.x2,current.bb.y2],inset(contentBox(b.box,limits.title),r.part))||
          current.pins.some(q=>!inside([q.x,q.y,q.x,q.y],inset(contentBox(b.box,limits.title),r.part))))
        log.push('器件或引脚未在指定区域 '+b.name+' '+p.ref);
    }
    if(plan.blocks.reduce((n,b)=>n+b.parts.length,0)!==geo.parts.length)log.push('现场器件数量与方案不符');
  }
  for(const [i,b] of zones.entries()){
    for(const v of frameLimits(b,i,limits))log.push(v.code+' '+i);
    if(zones.slice(0,i).some(q=>overlap(q,b,r.frame)))log.push('框间距不足 '+i);
  }
  for (const pl of frames) {
    if (!pl || pl.length < 8) continue;
    const xs = [], ys = [];
    for (let i = 0; i + 1 < pl.length; i += 2) { xs.push(pl[i]); ys.push(pl[i + 1]); }
    boxes.push({ x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) });
  }
  const blockIndex=new Map(plan?.blocks.flatMap((b,i)=>b.parts.map(p=>[p.ref,i]))??[]);
  const blockOf = (p) => blockIndex.get(p.des)??boxes.findIndex(b => p.x >= b.x1 - 2 && p.x <= b.x2 + 2 && p.y >= b.y1 - 2 && p.y <= b.y2 + 2);

  const pinList = [];
  for (const p of geo.parts) for (const q of p.pins) pinList.push({ des: p.des, n: q.n, x: q.x, y: q.y, s: q.s });
  const bodies = geo.parts.filter(p => p.bb).map(p => ({ des: p.des, bb: p.bb }));

  const physical = new Map();
  for (const pin of pinList) {
    const key = pin.des + '.' + pin.n;
    if (!pin.des || pin.n == null || physical.has(key) || !Number.isFinite(pin.x) || !Number.isFinite(pin.y) ||
        !['left', 'right', 'top', 'bottom'].includes(pin.s)) throw new Error('引脚几何无效或身份重复: ' + key);
    physical.set(key, pin);
  }
  const byNet = new Map();
  const missing = [];
  for (const [k, net] of Object.entries(intent)) {
    const pin = physical.get(k);
    if (!pin) { missing.push(k); continue; }
    if (net === null) continue;
    (byNet.get(net) || byNet.set(net, []).get(net)).push(pin);
  }
  const unplanned = [...physical.keys()].filter(pin => !Object.hasOwn(intent, pin));
  if (missing.length || unplanned.length || !byNet.size) {
    throw new Error('意图不完整。缺几何: ' + missing.join(', ') + '；未登记引脚: ' + unplanned.join(', '));
  }
  const signalNets=signalOrder(pinList.map(p=>({...p,net:intent[p.des+'.'+p.n]})),plan);
  if(signalNets.length&&opts.topology==='perpin')
    throw Error('--per-pin 只接受全为电源或地的意图，信号需同区实体连线 '+signalNets.join(', '));
  const netOrder=[...signalNets,...[...byNet.keys()].filter(k=>isRail(k,plan)).sort((a,b)=>byNet.get(b).length-byNet.get(a).length)];
  const annotations=(geo.annotations??[]).map(textBox);
  const flowPlan=plan??{blocks:[{name:'全页',parts:geo.parts.map(p=>({ref:p.des}))}]};
  const flowOf=objects=>auditFlow({...objects,parts:geo.parts.map(p=>({...p,ref:p.des}))},flowPlan,intent,{planning:!plan});

  const ctx = { usedSegs: [], bodies, flags: [] };
  const remember=g=>{
    if(g.flag){
      g.segs=uniqueBranches(g.pts);
      g.line=g.segs;
    }
    groups.push(g);
    ctx.usedSegs.push(...g.segs);
    if(g.flag){
      g.flag.box=textBox({text:g.net,x:g.flag.x,y:g.flag.y});
      ctx.flags.push(g.flag);
    }
  };
  let groups = [];
  for (const net of netOrder) {
    const pins = byNet.get(net);
    // 信号严格按目标分区合组，仅电源和地允许进一步分簇
    const byBlock = new Map();
    for (const p of pins) { const b = blockOf(p); (byBlock.get(b) || byBlock.set(b, []).get(b)).push(p); }
    if(!isRail(net,plan)){
      for(const cl of byBlock.values()){
        const blocked=s=>!permitted(s)||edges.some(e=>touches(s,e))||
          annotations.some(b=>hits(s,b))||bodies.some(b=>segHitsBox(s,b.bb))||
          pinList.some(p=>!cl.includes(p)&&pointOnSegStrict(p.x,p.y,s));
        const g=localTree(net,cl,{blocked,used:ctx.usedSegs});
        if(g)remember(g);
        else log.push('同区信号无可行走廊，移动或旋转后重试 '+net+' '+cl.map(p=>p.des+'.'+p.n).join(','));
      }
      continue;
    }
    if (opts.topology === 'perpin'||(!opts.chain&&byBlock.size===pins.length)) {
      if (!ctx.levelMap) {
        const m = new Map();
        const cols = new Map();
        for (const q of pinList) {
          const horiz = q.s === 'left' || q.s === 'right';
          const key = horiz ? q.s + '|' + q.x : q.s + '|' + q.y;
          (cols.get(key) || cols.set(key, []).get(key)).push(q);
        }
        for (const [, arr] of cols) {
          const horiz = arr[0].s === 'left' || arr[0].s === 'right';
          arr.sort((a, b) => horiz ? (a.y - b.y) : (a.x - b.x));
          arr.forEach((q, i) => m.set(q.des + '.' + q.n, i % 3));
        }
        ctx.levelMap = m;
      }
      const c = { usedSegs: ctx.usedSegs, bodies, flags: ctx.flags, ownDes: new Set(pins.map(x => x.des)), others: pinList.filter(q => !pins.some(s => s.des === q.des && s.n === q.n)), bounds, level: (q) => ctx.levelMap.get(q.des + '.' + q.n) || 0, rotMap: opts.rotMap };
      for (const g of planPerPin(net, pins, {...c,edges,permitted,permittedLabel})) remember(g);
      continue;
    }
    const clusters = [];
    for (const [, arr] of byBlock) { if (arr.length > 8) for (const cl of clusterPins(arr, 130)) clusters.push(cl); else clusters.push(arr); }
    for (const cl of clusters) {
      const ownDes = new Set(cl.map(p => p.des));
      const others = pinList.filter(q => !cl.some(s => s.des === q.des && s.n === q.n));
      const c = { usedSegs: ctx.usedSegs, bodies, flags: ctx.flags, ownDes, others, bounds };
      let best = null;
      const evalCand = cand => {
        if(!cand) return;
        const label=textBox({text:net,x:cand.flag.x,y:cand.flag.y});
        if(!permittedLabel(label)||cand.segs.some(s=>!permitted(s)||edges.some(e=>touches(s,e)))||ctx.flags.some(f=>overlap(f.box,label))){
          cand.hard+=100; cand.cost+=100000;
        }
        if(!best||cand.cost<best.cost) best=cand;
      };
      const byX = (a, b) => (a.x - b.x) || (a.y - b.y);
      const byY = (a, b) => (a.y - b.y) || (a.x - b.x);
      const xs0 = cl.map(p => p.x), ys0 = cl.map(p => p.y);
      const spreadX = Math.max(...xs0) - Math.min(...xs0), spreadY = Math.max(...ys0) - Math.min(...ys0);
      const orders = spreadX >= spreadY ? [byX, byY] : [byY, byX];
      if (opts.chain && cl.length <= (opts.chainMaxPins ?? 6)) for (const ord of orders) for (const el of ['x', 'y']) for (const lead of [20, 30, 40]) evalCand(buildChain(net, cl, c, ord, el, lead));
      if (!best || best.hard > (opts.chain ? 12 : 0)) {
        for (const mode of ['h', 'v']) {
          const lo = mode === 'h' ? Math.min(...ys0) : Math.min(...xs0);
          const hi = mode === 'h' ? Math.max(...ys0) : Math.max(...xs0);
          for (let cc = lo - 140; cc <= hi + 140; cc += 10) {
            for (const side of [-1, 1]) for (const lead of [20, 30, 40]) evalCand(buildCandidate(net, cl, c, mode, cc, side, lead));
          }
        }
      }
      if (!best) { log.push('❌ 无解 ' + net + ' ' + cl.map(p => p.des + '.' + p.n).join(',')); continue; }
      remember(best);
    }
  }

  // 全局体检
  const audit = [...log];
  const old=opts.replaceId?geo.wires.find(w=>w.id===opts.replaceId):undefined;
  const frozen=geo.wires.filter(w=>w!==old);
  if(opts.replaceId){
    if(old?.locked!==false||plan?.lockedWires?.includes(old?.id))audit.push('线组已锁定');
    if(!plan||!old?.net||isRail(old.net,plan)||opts.wipe||
        frozen.some(w=>w.net===old.net)||geo.flags.some(f=>f.net===old.net))
      audit.push('仅支持唯一带名信号线组的原位修改，需要 --layout 与有效 --replace-id');
    groups=groups.filter(g=>g.net===old?.net&&!g.flag);
    if(groups.length!==1)audit.push('目标信号跨组或无解，保持现场');
    for(const g of groups)for(const w of frozen)for(const path of paths(w.line))
      for(const s of segments(path))if(g.segs.some(t=>touches(t,s)&&(
          overlapCollinear(t,s)||pointOnSegStrict(t[0],t[1],s)||pointOnSegStrict(t[2],t[3],s)||
          pointOnSegStrict(s[0],s[1],t)||pointOnSegStrict(s[2],s[3],t))))audit.push('候选与冻结线重合或形成接点 '+w.id);
  }
  const model={wires:groups.map((g,i)=>({id:String(i),line:g.line??g.pts,net:g.flag?'':g.net})),
    flags:groups.filter(g=>g.flag).map(g=>({...g.flag,net:g.net}))};
  if(opts.replaceId){
    model.wires.push(...canvasWires(frozen));
    model.flags.push(...geo.flags);
  }
  const flow=flowOf(model);
  for(const item of [...flow.issues,...flow.missing])audit.push(JSON.stringify(item));
  const review=frameIssues(frames,model.wires.flatMap(w=>paths(w.line).map(line=>({...w,line}))),model.flags,r);
  if(zones.length&&!plan&&opts.dryRun===false)audit.push('写入分区页前须用 --layout 核对分区归属');
  for(const g of groups){
    if(!g.segs.every(permitted))audit.push('WIRE-MARGIN '+g.net);
    if(g.flag&&!permittedLabel(g.flag.box))audit.push('LABEL-MARGIN '+g.net);
  }
  for(const hit of review.crossing)audit.push('FRAME-CROSS '+hit.net+' '+hit.segment);
  for(const hit of review.nearLine)audit.push('FLAG-NEAR-FRAME '+hit);
  for(const hit of review.openBoxes)audit.push('OPEN-FRAME '+hit);
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    const gPins = g.pins || (g.pin ? [g.pin] : []);
    for (const s of g.segs) for (const p of pinList) {
      if (gPins.includes(p.des + '.' + p.n)) continue;
      if (pointOnSeg(p.x, p.y, s)) audit.push('PIN-ON-SEG ' + g.net + ' 过 ' + p.des + '.' + p.n + ' @' + p.x + ',' + p.y);
    }
    for (let j = i + 1; j < groups.length; j++) {
      for (const s1 of g.segs) for (const s2 of groups[j].segs) {
        if (overlapCollinear(s1, s2)) audit.push('OVERLAP ' + g.net + ' ~ ' + groups[j].net);
        else {
          for (const q of [[s1[0], s1[1]], [s1[2], s1[3]]]) if (pointOnSegStrict(q[0], q[1], s2)) audit.push('T-JOIN ' + g.net + ' 端点压 ' + groups[j].net);
          for (const q of [[s2[0], s2[1]], [s2[2], s2[3]]]) if (pointOnSegStrict(q[0], q[1], s1)) audit.push('T-JOIN ' + groups[j].net + ' 端点压 ' + g.net);
        }
      }
      if(!g.flag||!groups[j].flag)continue;
      const d = Math.hypot(g.flag.x - groups[j].flag.x, g.flag.y - groups[j].flag.y);
      if(overlap(g.flag.box,groups[j].flag.box))audit.push('FLAG-TEXT '+g.net+' ~ '+groups[j].net);
      if (d < FLAG_GAP) audit.push('FLAG-DIST ' + g.net + '~' + groups[j].net + ' d=' + Math.round(d) + ' @' + g.flag.x + ',' + g.flag.y);
    }
    if(g.flag)for (const p of pinList) if (!gPins.includes(p.des + '.' + p.n) && Math.abs(p.x - g.flag.x) < 2.5 && Math.abs(p.y - g.flag.y) < 2.5) audit.push('FLAG-ON-PIN ' + g.net + ' ' + p.des + '.' + p.n);
  }
  for (const group of groups) {
    if (group.pts.some(([x, y]) => x < bounds.x1 || x > bounds.x2 || y < bounds.y1 || y > bounds.y2)) {
      audit.push('OUTSIDE-SHEET ' + group.net);
    }
    if (group.segs.some(segment => bodies.some(body => segHitsBox(segment, body.bb)))) {
      audit.push('BODY-CROSS ' + group.net);
    }
  }
  for(const g of groups)if(g.segs.some(s=>annotations.some(box=>hits(s,box))))audit.push('TEXT-CROSS '+g.net);
  const issues = [...new Set(audit)];
  const existing = { wires: geo.wires.length, flags: geo.flags.length };
  if (!groups.length) issues.push('没有可执行的导线组');
  if (opts.wipe&&opts.dryRun===false)issues.push("禁止整页清线");
  if (!opts.wipe && !opts.replaceId && (existing.wires || existing.flags)) issues.push('当前页已有导线或旗标，使用局部替换，禁止整页清线');
  if (opts.dryRun !== false) return { ok: issues.length === 0, mode: 'plan', target, existing, groups, flow, issues };
  if (issues.length) return { ok: false, mode: 'plan-rejected', target, issues };

  async function source(method, args) {
    const result = await cli.exec(
      'return await ' + method + '(__CLI__.args);', 60000, { ...sourceAddress, ...args });
    if (result?.ok !== true) throw new Error(method + ' 失败: ' + (result?.error?.message || '缺少成功结果'));
    return result.value;
  }

  async function snapshot() {
    await cli.waitConsistent();
    await cli.requireDocument('schematic', target);
    return cli.exec(readObjects);
  }

  const checkPages=async()=>{
    if(!multi)return;
    const ids=await cli.exec(`const page=await eda.dmt_Schematic.getCurrentSchematicPageInfo();
const all=await eda.dmt_Schematic.getAllSchematicPagesInfo();
return all.filter(p=>p.parentSchematicUuid===page.parentSchematicUuid).map(p=>p.uuid).sort();`);
    if(JSON.stringify(ids)!==JSON.stringify(geo.pageIds))throw Error('同图册页面清单变化，核对现场，不重复写入');
  };
  await checkPages();
  const frozenPins=multi?await readNetlist(cli):undefined;
  const verifyNets=async()=>{
    await checkPages();
    const actual=await readNetlist(cli);
    return multi?comparePage(intent,actual,[...physical.keys()],frozenPins):compareNetlist(intent,actual);
  };
  let started = false;
  let savedConfirmed = false;
  try {
    const before = await snapshot();
    if (JSON.stringify(before) !== JSON.stringify({ wires: geo.wires, flags: geo.flags })) {
      throw new Error('规划后原理图导线或旗标已变化，请重新规划');
    }
    const assertFrozen=objects=>{
      if(!old)return;
      const canonical=rows=>JSON.stringify([...rows].sort((a,b)=>String(a.id).localeCompare(String(b.id))));
      if(canonical(objects.wires.filter(w=>w.id!==old.id))!==canonical(frozen)||
        canonical(objects.flags)!==canonical(geo.flags)||!objects.wires.some(w=>w.id===old.id&&w.net===old.net))
        throw Error('非目标线或旗标变化，停止并回读');
    };
    for (let offset = 0; offset < groups.length;) {
      const batch = groups.slice(offset, offset + (offset === 0 ? 1 : CREATE_BATCH_SIZE));
      for (const g of batch) {
        started = true;
        if(old){
          await cli.requireDocument('schematic',target);
          const actual=await cli.exec('const a=__CLI__.args;const d=await eda.dmt_SelectControl.getCurrentDocumentInfo();if(d.uuid!==a.doc)throw Error("页面变化");const w=await eda.sch_PrimitiveWire.modify(a.id,{line:a.line});return w?.getState_PrimitiveId();',
            60000,{doc:target.documentId,id:old.id,line:g.line});
          if(actual!==old.id)throw Error('局部修改未确认，先回读');
          g.wireId=old.id;continue;
        }
        const wire = await source('eda.sch_SourcePrimitiveWire.add', g.flag?{line:g.line}:{line:g.line,net:g.net});
        if (!wire?.primitiveId) throw new Error('导线未返回 ID: ' + g.net);
        g.wireId = wire.primitiveId;
      }
      const wired = await snapshot();assertFrozen(wired);
      for (const g of batch) {
        const line = wired.wires.find(item => item.id === g.wireId)?.line;
        const points = (line ?? []).flat(Infinity);
        if (!g.pts.every(([x, y]) => points.some((v, i) => i % 2 === 0 &&
            Math.abs(v - x) < 0.01 && Math.abs(points[i + 1] - y) < 0.01))) {
          throw new Error('导线坐标读回不符: ' + g.net);
        }
      }
      for (const g of batch) {
        if(!g.flag)continue;
        const flag = await source('eda.sch_SourcePrimitiveComponent.addNetFlag', {
          type: g.flag.type, net: g.net, x: g.flag.x, y: g.flag.y, rotation: g.flag.rot ?? 0,
        });
        if (!flag?.primitiveId) throw new Error('旗标未返回 ID: ' + g.net);
        g.flagId = flag.primitiveId;
      }
      const flagged = await snapshot();
      for (const g of batch) {
        if(!g.flag)continue;
        const flag = flagged.flags.find(item => item.id === g.flagId);
        if (!flag || flag.net !== g.net || Math.abs(flag.x - g.flag.x) >= 0.01 || Math.abs(flag.y - g.flag.y) >= 0.01) {
          throw new Error('旗标读回不符: ' + g.net);
        }
      }
      offset += batch.length;
      log.push('Step ' + (log.length + 1) + ' ✓ 已读回导线组和旗标 ' + offset + '/' + groups.length);
    }
    const readFlow=async()=>{
      const objects=await snapshot();assertFrozen(objects);
      return flowOf({...objects,wires:canvasWires(objects.wires)});
    };
    const readback=await readFlow();
    if(readback.issues.length||readback.missing.length)return {ok:false,target,log,partialChanges:true,flow:readback};
    const beforeSave = await verifyNets();
    if (!beforeSave.ok) return { ok: false, target, log, partialChanges: true, netlist: beforeSave };
    await cli.requireDocument('schematic', target);
    const saved = await cli.exec(`
const doc = await eda.dmt_SelectControl.getCurrentDocumentInfo();
if (doc?.uuid !== __CLI__.args.documentId) throw new Error("保存前活动页已变化");
return await eda.sch_Document.save();`, 60000, { documentId: target.documentId });
    if (saved !== true && saved?.saved !== true) throw new Error('EDA 未确认保存');
    savedConfirmed = true;
    const persist = await cli.waitPersist(target.projectId);
    await cli.waitConsistent();
    await cli.requireDocument('schematic', target);
    const netlist = await verifyNets();
    const finalFlow=await readFlow();
    if (!netlist.ok||finalFlow.issues.length||finalFlow.missing.length)
      return {ok:false,target,log,saved:true,netlist,flow:finalFlow};
    log.push('Step ' + (log.length + 1) + ' ✓ 已保存并重新读取逐脚网表');
    return { ok: true, target, log, saved: true, persist, netlist, flow:finalFlow,
      groups: groups.map(({ net, wireId, flagId }) => ({ net, wireId, flagId })) };
  } catch (error) {
    if (!started) throw error;
    return { ok: false, target, log, partialChanges: true, saved: savedConfirmed, error: error.message };
  }
}

runMain(import.meta.url, async () => {
  const args = process.argv.slice(2);
  const optional=key=>{
    const i=args.indexOf(key);
    if(i<0)return;
    if(!args[i+1]||args[i+1].startsWith('--'))throw Error(key+' 缺少参数');
    return args.splice(i,2)[1];
  };
  const partsPath=optional('--parts'),n=optional('--pages');
  const pages=n===undefined?undefined:Number(n);
  if(n!==undefined&&(!Number.isSafeInteger(pages)||pages<1))throw Error('页数须为正整数');
  const parts=partsPath?JSON.parse(readFileSync(partsPath,'utf8').replace(/^\uFEFF/,'')):undefined;
  const posId=args.indexOf('--replace-id');
  let replaceId;
  if(posId>=0){
    if(!args[posId+1]||args[posId+1].startsWith('--'))throw Error('--replace-id 缺少导线 ID');
    replaceId=args.splice(posId,2)[1];
  }
  const pos=args.indexOf('--layout');
  let layout;
  if(pos>=0){
    if(!args[pos+1]||args[pos+1].startsWith('--'))throw Error('--layout 需要版式文件');
    layout=JSON.parse(readFileSync(args[pos+1],'utf8').replace(/^\uFEFF/,''));
    args.splice(pos,2);
  }
  if(args.includes('--apply')&&args.includes('--wipe'))throw Error('2.7 通用入口禁止整页清线。用局部替换清单，保留未涉及的线和旗标。');
  const input = args.filter(arg => !arg.startsWith('--'));
  if (input.length !== 1 || (args.includes('--apply') && args.includes('--dry-run')) ||
      (args.includes('--per-pin') && args.includes('--chain')) || args.some(arg => arg.startsWith('--') &&
      !['--apply', '--dry-run', '--wipe', '--per-pin', '--chain'].includes(arg))) {
    throw new Error('用法: node tools/route-nets.mjs <intent.json> --layout <方案.json> [--dry-run | --apply] [--parts 选型.json] [--pages 页数] [--replace-id 导线ID] [--per-pin | --chain]');
  }
  const cli=await connect();
  const intent=readIntent(input[0]);
  const report = await main({ cli,intentPath: input[0], layout, replaceId, dryRun: !args.includes('--apply'),
    wipe: args.includes('--wipe'), topology: args.includes('--per-pin') ? 'perpin' : undefined, chain: args.includes('--chain') });
  if(args.includes('--apply')&&report.saved){
    report.gate=await savedGate('schematic',async()=>{
      const {checkSchematic}=await import('./sch-gate.mjs');
      await cli.requireDocument('schematic',report.target);
      return checkSchematic(cli,intent,pages,layout,parts,report.target);
    },report.target);
  }
  console.log(JSON.stringify(report, null, 2));
  if(!report.ok||report.gate?.status==='BLOCKED')return 1;
  return report.gate?.status==='INCOMPLETE'?2:0;
});
