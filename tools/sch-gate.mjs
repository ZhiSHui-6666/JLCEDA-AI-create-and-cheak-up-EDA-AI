#!/usr/bin/env node
/**
 * check-schematic gate script — 原理图审图自动项
 * 用法：node tools/sch-gate.mjs [--json]
 * 退出码：0 = 自动项通过；1 = 自动项失败；2 = 缺测或连接异常
 */
import { connect, runMain } from '../lib/eda.mjs';
import { FLAG_GAP } from '../lib/rules.mjs';
import { classifySch } from './drc-severity.mjs';
import { readIntent, readNetlist, compareNetlist } from './sch-net-verify.mjs';

const CODE_DRC = `
const r = await eda.sch_Drc.check(true, false, true);
if (!Array.isArray(r)) throw new Error('原理图 DRC 明细缺失');
const out = { total: 0, groups: [] };
for (const v of (r || [])) {
  out.total++;
  out.groups.push({ type: v.type, rule: v.rule, n: (v.primitives || []).length, net: v.net || null });
}
return out;
`;

const CODE_PINS = `
const cs = await eda.sch_PrimitiveComponent.getAll();
const parts = cs.filter(c => String(c.getState_ComponentType()) === 'part');
const wires = await eda.sch_PrimitiveWire.getAll();
// 导线所有节点（端点与折点都是合法连接点）
const ends = new Set();
for (const w of wires) {
  const line = w.getState_Line().flat(Infinity);
  for (let i = 0; i + 1 < line.length; i += 2) ends.add(Math.round(line[i]) + ',' + Math.round(line[i + 1]));
}
const near = (x, y) => {
  for (const k of ends) {
    const [ex, ey] = k.split(',').map(Number);
    if (Math.abs(ex - x) < 2.5 && Math.abs(ey - y) < 2.5) return true;
  }
  return false;
};
const floating = [], nc = [];
let total = 0;
for (const c of parts) {
  const d = c.getState_Designator ? c.getState_Designator() : '?';
  const pins = await c.getAllPins();
  const norm = Array.isArray(pins) ? pins : (pins?.pins || pins?.list);
  if (!Array.isArray(norm) || !norm.length) throw new Error('引脚读回缺失: ' + d);
  for (const p of norm) {
    total++;
    if (p.noConnected) { nc.push({ d, num: p.pinNumber, name: p.pinName }); continue; }
    if (!near(p.x, p.y)) floating.push({ d, num: p.pinNumber, name: p.pinName, x: p.x, y: p.y });
  }
}
// 网络计数口径：导线网名 ∪ 旗标网名（电源/地旗标也计入）
const netSet = new Set(wires.map(w => w.getState_Net()).filter(Boolean));
for (const c of cs) {
  if (String(c.getState_ComponentType()) !== 'netflag') continue;
  const n = c.getState_Net ? c.getState_Net() : null;
  if (n) netSet.add(n);
}
return { parts: parts.length, pins: total, floating, nc, nets: netSet.size, wires: wires.length, namedWires: wires.filter(w => w.getState_Net && w.getState_Net()).length };
`;

// G8 版面结构：分区线 + 标题 + 避标题栏；标题不压元件
const CODE_LAYOUT = `
const page = await eda.dmt_Schematic.getCurrentSchematicPageInfo();
const W = (page && page.titleBlockData && Number(page.titleBlockData.Width && page.titleBlockData.Width.value));
const H = (page && page.titleBlockData && Number(page.titleBlockData.Height && page.titleBlockData.Height.value));
if (!(W > 0 && H > 0)) throw new Error("图幅尺寸缺失，无法检查图面");
// 标题栏区：右下角（A4 默认模板：右 ~30% 宽 × 下 ~25% 高）
const titleZone = (x, y) => x > W * 0.7 && y < H * 0.25;
const polys = await eda.sch_PrimitivePolygon.getAll();
const texts = await eda.sch_PrimitiveText.getAll();
const rects = await eda.sch_PrimitiveRectangle.getAll();
const lines = [];
for (const p of polys) {
  let pts = null;
  try { pts = p.getState_Line ? p.getState_Line() : null; } catch (e) {}
  if (!pts) continue;
  lines.push(pts);
}
const inTitle = [];
for (const pts of lines) {
  for (let i = 0; i + 1 < pts.length; i += 2) {
    if (titleZone(pts[i], pts[i + 1])) { inTitle.push(pts[i] + ',' + pts[i + 1]); break; }
  }
}
const isNote = (s) => /请|勿|注意|后续|正常使用|非必要|feedback|更新库/i.test(s) || String(s).trim().length > 14 || /^[A-Z0-9_+\-]+$/.test(String(s).trim());
const titles = texts.map(t => {
  let c = '', x = 0, y = 0;
  try { c = t.getState_Content ? String(t.getState_Content()) : ''; } catch (e) {}
  try { x = t.getState_X ? t.getState_X() : 0; } catch (e) {}
  try { y = t.getState_Y ? t.getState_Y() : 0; } catch (e) {}
  return { c, x, y };
}).filter(t => t.c && t.c.trim() && !isNote(t.c));
// G8 附加：标题不压元件（文字框 ≈ 高 20 × 宽 字数*14）
const parts = (await eda.sch_PrimitiveComponent.getAll()).filter(c => String(c.getState_ComponentType()) === 'part');
const partBox = [];
for (const p of parts) {
  const pins = await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(p.getState_PrimitiveId());
  if (!Array.isArray(pins) || !pins.length) throw new Error('布局引脚读回缺失');
  const xs = pins.map(q => q.x), ys = pins.map(q => q.y);
  partBox.push({ d: p.getState_Designator ? p.getState_Designator() : '?', minx: Math.min(...xs), maxx: Math.max(...xs), miny: Math.min(...ys), maxy: Math.max(...ys), _pins: pins.map(q => [q.x, q.y]) });
}
const titleOnPart = [];
for (const t of titles) {
  const tx1 = t.x, ty1 = t.y, tx2 = t.x + String(t.c).length * 14, ty2 = t.y + 20;
  for (const b of partBox) {
    if (tx1 < b.maxx && b.minx < tx2 && ty1 < b.maxy && b.miny < ty2) { titleOnPart.push(t.c + '~' + b.d); break; }
  }
}
// G9 旗标中心距，按原理图单位计算。
const cs2 = await eda.sch_PrimitiveComponent.getAll();
const flagPts = cs2.filter(c => String(c.getState_ComponentType()) === 'netflag')
  .map(f => ({ n: f.getState_Net(), x: Math.round(f.getState_X()), y: Math.round(f.getState_Y()) }));
const close = [];
for (let i = 0; i < flagPts.length; i++) for (let j = i + 1; j < flagPts.length; j++) {
  const a = flagPts[i], b = flagPts[j];
  const d = Math.hypot(a.x - b.x, a.y - b.y);
  if (d < ${FLAG_GAP}) close.push(a.n + '(' + a.x + ',' + a.y + ') ~ ' + b.n + '(' + b.x + ',' + b.y + ') d=' + Math.round(d));
}
// G10 出框：导线/旗标不得穿越分区线（范围按图纸尺寸比例）
const vlines = lines.filter(p => p.length === 4 && Math.round(p[0]) === Math.round(p[2]))
  .map(p => Math.round(p[0])).filter(x => x > W * 0.05 && x < W * 0.95);
const wires = await eda.sch_PrimitiveWire.getAll();
const crossing = [];
for (const w of wires) {
  const l = w.getState_Line() || []; if (l.length < 4) continue;
  const x1 = Math.round(l[0]), x2 = Math.round(l[2]);
  for (const X of vlines) {
    if (Math.min(x1, x2) < X && Math.max(x1, x2) > X) crossing.push((w.getState_Net() || '?') + ' @y' + Math.round(l[1]));
  }
}
// G11 重复文字：线名与旗标同网同名在同一端点 → 双字叠印
const dupNames = [];
for (const w of wires) {
  const l = w.getState_Line() || []; if (l.length < 4) continue;
  const net = w.getState_Net();
  if (!net) continue;
  const ends2 = [[Math.round(l[0]), Math.round(l[1])], [Math.round(l[2]), Math.round(l[3])]];
  for (const [x, y] of ends2) {
    const f = flagPts.find(p => p.x === x && p.y === y && p.n === net);
    if (f) dupNames.push(net + '(' + x + ',' + y + ')');
  }
}
const nearLine = flagPts.filter(f => vlines.some(X => Math.abs(f.x - X) < 12)).map(f => f.n + '(' + f.x + ',' + f.y + ')');
// G12 文字叠印估算：EDA 会在带网名的导线旁画网名文字（高≈20），引脚也画号+名（高≈20）
// 引脚间距一旦 < 文字高，必然叠字——这条只能靠估算几何，EDA 不暴露文字位置
const TEXT_H = 20;
const labelBoxes = [];
for (const w of wires) {
  const l = w.getState_Line() || []; if (l.length < 4) continue;
  const net = w.getState_Net ? w.getState_Net() : null;
  if (!net) continue;
  const x1 = Math.min(l[0], l[2]), x2 = Math.max(l[0], l[2]);
  labelBoxes.push({ net, x1, y1: l[1] - TEXT_H / 2, x2: Math.max(x2, x1 + String(net).length * 10), y2: l[1] + TEXT_H / 2 });
}
const pinBoxesText = [];
for (const b of partBox) {
  // 用引脚中心 ±25 作为"引脚号+名"文字框
  for (const q of b._pins || []) pinBoxesText.push({ d: b.d, x1: q[0] - 25, x2: q[0] + 25, y1: q[1] - TEXT_H / 2, y2: q[1] + TEXT_H / 2 });
}
let textCollide = 0;
for (const a of labelBoxes) for (const b of pinBoxesText) {
  if (a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2) textCollide++;
}
for (let i = 0; i < labelBoxes.length; i++) for (let j = i + 1; j < labelBoxes.length; j++) {
  const a = labelBoxes[i], b = labelBoxes[j];
  if (a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2) textCollide++;
}
// G13 分区框/标题/内容对齐
const boxes = [];
for (const pts of lines) {
  if (pts.length < 8) continue;                   // 4 点及以上（允许闭合点重复）
  const xs = [], ys = [];
  for (let i = 0; i + 1 < pts.length; i += 2) { xs.push(pts[i]); ys.push(pts[i + 1]); }
  const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
  if (w < 20 || h < 20) continue;                 // 忽略退化成线的多边形
  boxes.push({ x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) });
}
const boxOverlap = [];
for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
  const a = boxes[i], b = boxes[j];
  if (a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2) boxOverlap.push(i + '/' + j);
}
const emptyBox = [], orphanPart = [];
for (const bx of boxes) {
  const inner = partBox.filter(p => p.minx >= bx.x1 - 5 && p.maxx <= bx.x2 + 5 && p.miny >= bx.y1 - 5 && p.maxy <= bx.y2 + 5);
  if (!inner.length) emptyBox.push('(' + bx.x1 + ',' + bx.y1 + ',' + bx.x2 + ',' + bx.y2 + ')');
}
for (const p of partBox) {
  const inside = boxes.some(bx => p.minx >= bx.x1 - 5 && p.maxx <= bx.x2 + 5 && p.miny >= bx.y1 - 5 && p.maxy <= bx.y2 + 5);
  if (!inside) orphanPart.push(p.d);
}
const badTitle = [];
for (const t of titles) {
  const ok = boxes.some(bx => t.x >= bx.x1 - 20 && t.x <= bx.x2 + 20 && t.y >= bx.y2 - 45 && t.y <= bx.y2 + 45);
  if (!ok) badTitle.push(t.c);
}
return { lineCount: lines.length, rectCount: rects.length, titleCount: titles.length, titles: titles.map(t => t.c), inTitle, titleOnPart, flagCount: flagPts.length, closeFlags: close, vlines, crossing, nearLine, dupNames,
  textCollide, labelCount: labelBoxes.length, pinTextBoxes: pinBoxesText.length,
  boxCount: boxes.length, boxOverlap, emptyBox, orphanPart, badTitle };
`;

const CODE_META = `
const page = await eda.dmt_Schematic.getCurrentSchematicPageInfo();
const pages = await eda.dmt_Schematic.getAllSchematicPagesInfo();
if (!page?.titleBlockData || !Array.isArray(pages)) throw new Error("缺少标题栏或分页数据");
return { page: { id: page.uuid, visible: page.showTitleBlock, fields: page.titleBlockData },
  pages: pages.filter(p => p.parentSchematicUuid === page.parentSchematicUuid).map(p => ({ id: p.uuid, name: p.name })) };
`;

export async function checkSchematic(cli, intent, expectedPages) {
  const target = await cli.requireDocument('schematic');
  await cli.waitConsistent();
  const meta = await cli.exec(CODE_META);
  if (!meta?.page || meta.page.id !== target.documentId || !meta.page.fields ||
      !Array.isArray(meta.pages) || !meta.pages.some(page => page.id === target.documentId)) {
    throw new Error('无法确认标题栏、当前页与所属原理图的分页关系');
  }
  const drc = await cli.exec(CODE_DRC);
  const pins = await cli.exec(CODE_PINS);
  const layout = await cli.exec(CODE_LAYOUT);
  const blockers = [];
  const fields = ['Company', 'Drawed', 'Reviewed', 'Part Number', 'Version', 'Page Size'];
  const missing = fields.filter(key => !String(meta.page.fields[key]?.value ?? '').trim());
  if (meta.page.visible !== true || missing.length) blockers.push('G4 标题栏未显示或缺项: ' + missing.join(', '));
  const pageNames = meta.pages.map(page => String(page.name ?? '').trim());
  if (pageNames.some(name => !name) || new Set(pageNames).size !== pageNames.length ||
      (expectedPages !== undefined && meta.pages.length !== expectedPages)) blockers.push('G5 分页清单与意图不符');
  if (!pins.parts || !pins.pins) blockers.push('G2 未读到有效器件引脚');
  if (pins.floating.length) blockers.push('G2 疑似浮空脚: ' + pins.floating.length);
  const drcErrors = drc.groups.filter(group => classifySch(group.rule) === 'error');
  if (drcErrors.length) blockers.push('DRC 错误级: ' + drcErrors.map(group => group.rule).join(', '));
  const geometryChecks = [
    ['G8 标题栏区内几何', layout.inTitle?.length],
    ['G8 标题压器件', layout.titleOnPart?.length],
    ['G9 旗标过近', layout.closeFlags?.length],
    ['G10 导线跨分区线或旗标贴线', (layout.crossing?.length ?? 0) + (layout.nearLine?.length ?? 0)],
    ['G11 同端点文字重复', layout.dupNames?.length],
    ['G12 文字包围盒疑似叠印', layout.textCollide],
    ['G13 分区框布局异常', (layout.boxOverlap?.length ?? 0) + (layout.emptyBox?.length ?? 0) +
      (layout.orphanPart?.length ?? 0) + (layout.badTitle?.length ?? 0)],
  ];
  if (layout.boxCount > 0 && layout.titleCount === 0) blockers.push('G8 有分区框但无功能标题');
  for (const [check, count] of geometryChecks) if (count > 0) blockers.push(check + ': ' + count);
  const netlist = intent ? compareNetlist(intent, await readNetlist(cli)) : null;
  if (netlist && !netlist.ok) blockers.push('逐脚网表与意图不一致');
  await cli.requireDocument('schematic', target);
  return { verdict: blockers.length ? 'FAIL' : 'SCHEMATIC-AUTO-PASS', target, blockers,
    drc, pins, layout, meta, netlist, pending: [
      '逐脚核对真 NC 与封装',
      '目视核对文字、图面与版面层级',
      ...(expectedPages === undefined ? ['与设计快照核对预期页数'] : []),
      ...(!netlist ? ['使用 --intent 进行逐脚网表比对'] : []),
    ] };
}

runMain(import.meta.url, async () => {
  const args = process.argv.slice(2);
  const value = flag => args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined;
  const path = value('--intent');
  const pages = args.includes('--pages') ? Number(value('--pages')) : undefined;
  if ((args.includes('--intent') && (!path || path.startsWith('--'))) ||
      (pages !== undefined && (!Number.isInteger(pages) || pages < 1))) {
    throw new Error('用法: node tools/sch-gate.mjs [--intent <json>] [--pages <正整数>]');
  }
  const report = await checkSchematic(await connect(), path ? readIntent(path) : undefined, pages);
  console.log(JSON.stringify(report, null, 2));
  return report.blockers.length ? 1 : 0;
});
