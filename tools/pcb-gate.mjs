#!/usr/bin/env node
/**
 * check-pcb gate script — PCB 落板五项 + DRC 自动项
 * 用法：node tools/pcb-gate.mjs [--json]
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
import { readFileSync } from 'node:fs';
import { connect, runMain } from '../lib/eda.mjs';

const CODE_DRC = `
const r = await eda.pcb_Drc.check(false, false, true);
if (!Array.isArray(r)) throw new Error('PCB DRC 明细缺失');
let clearance = 0, connection = 0, other = 0;
const det = [];
for (const g of (r || [])) for (const sub of (g.list || [])) {
  if (!Array.isArray(sub.list)) throw new Error('PCB DRC 子组缺少明细');
  const n = sub.list.length;
  if (g.name === 'Clearance Error') { clearance += n; det.push(sub.name + ':' + n); }
  else if (g.name === 'Connection Error') connection += n;
  else other += n;
}
return { clearance, connection, other, det };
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

const CODE_GEOM = `
const straightPadPolygon = ${straightPadPolygon.toString()};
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
const rightAngles = [];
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
    if (Math.abs(180 - Math.acos(Math.max(-1, Math.min(1, dot))) * 180 / Math.PI - 90) < 2) rightAngles.push(kk);
  }
}
const non45 = lines.filter(l => {
  const ang = Math.abs(Math.atan2(l.y2 - l.y1, l.x2 - l.x1) * 180 / Math.PI) % 90;
  return Math.min(ang, Math.abs(ang - 45)) > 0.5 && ang > 0.5 && Math.abs(ang - 90) > 0.5;
}).length;
const widths = lines.map(l => ({ net: l.net, layer: l.L, width: l.w }));
const padContains = ${padContains.toString()};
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
  rightAngles, non45, widths, stubs, pads: pads.length
};
`;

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
  const blockers = [];
  if (!geometry.pads) blockers.push('未获取到 PCB 焊盘');
  if (drc.clearance) blockers.push('DRC 间距: ' + drc.clearance);
  if (drc.other) blockers.push('DRC 其他: ' + drc.other);
  if (!partial && drc.connection) blockers.push('DRC 连接错误: ' + drc.connection);
  if (geometry.rightAngles.length) blockers.push('直角: ' + geometry.rightAngles.length);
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

runMain(import.meta.url, async () => {
  const args = process.argv.slice(2);
  const at = args.indexOf('--widths');
  if (at >= 0 && (!args[at + 1] || args[at + 1].startsWith('--'))) throw new Error('--widths 需要 JSON 文件路径');
  const widths = at >= 0 ? JSON.parse(readFileSync(args[at + 1], 'utf8')) : {};
  const cli = await connect();
  const target = await cli.requireDocument('pcb');
  const drc = await cli.exec(CODE_DRC);
  const geometry = await cli.exec(CODE_GEOM);
  await cli.requireDocument('pcb', target);
  const report = assessPcb(drc, geometry, { partial: args.includes('--partial'), widths });
  const { widths: measured, ...summary } = geometry;
  console.log(JSON.stringify({ ...report, target, geometry: summary,
    pending: ['在对应阶段完成 PCB 人工检查及打样审查'] }, null, 2));
  return report.blockers.length ? 1 : 0;
});
