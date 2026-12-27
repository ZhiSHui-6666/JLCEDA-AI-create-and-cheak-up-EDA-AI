#!/usr/bin/env node
/**
 * check-schematic gate script — 原理图审图自动项
 * node tools/sch-gate.mjs --layout <plan.json> --intent <intent.json> --parts <parts.json> --pages 1
 * 退出码：0 = 自动项通过；1 = 自动项失败；2 = 缺测或连接异常
 */
import { connect, runMain } from '../lib/eda.mjs';
import { capture } from '../lib/sch-capture.mjs';
import {exportPage,verifyPage} from '../lib/sch-page.mjs';
import { auditSheet } from '../lib/sch-visual.mjs';
import { checkSvg } from '../lib/sch-wire-check.mjs';
import { auditFlow } from '../lib/sch-flow.mjs';
import { checkSelection } from '../lib/sch-selection.mjs';
import { expectedLayout } from '../lib/sch-layout.mjs';
import {readFileSync} from '../lib/workspace.mjs';
import { classifySch } from './drc-severity.mjs';
import { readIntent, readNetlist, compareNetlist,comparePage } from './sch-net-verify.mjs';

import {sheetDisplay} from '../lib/sch-display.mjs';
const CODE_DRC = `
const r = await eda.sch_Drc.check(true, false, true);
if (!Array.isArray(r)) throw new Error('原理图 DRC 明细缺失');
const out = { total: 0, groups: [] };
for (const v of (r || [])) {
  out.total++;
  out.groups.push({ type: v.type, rule: v.rule, n: (v.primitives || []).length, net: v.net || null,
    affected:(v.primitives||[]).map(p=>({ref:p.designator,id:p.primitiveId,sheet:p.sheet})) });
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

const CODE_META = `
const page = await eda.dmt_Schematic.getCurrentSchematicPageInfo();
const pages = await eda.dmt_Schematic.getAllSchematicPagesInfo();
if (!page?.titleBlockData || !Array.isArray(pages)) throw new Error("缺少标题栏或分页数据");
return { page: { id: page.uuid, visible: page.showTitleBlock, fields: page.titleBlockData },
  pages: pages.filter(p => p.parentSchematicUuid === page.parentSchematicUuid).map(p => ({ id: p.uuid, name: p.name })) };
`;

import {sheetContent,auditPage,recordPage,systemReview,projectProfile} from '../lib/design-audit.mjs';
export async function checkSchematic(cli, intent, expectedPages, plan, parts, expected,allow=[]) {
  const target = await cli.requireDocument('schematic',expected);
  await cli.waitConsistent();
  const meta = await cli.exec(CODE_META);
  if (!meta?.page || meta.page.id !== target.documentId || !meta.page.fields ||
      !Array.isArray(meta.pages) || !meta.pages.some(page => page.id === target.documentId)) {
    throw new Error('无法确认标题栏、当前页与所属原理图的分页关系');
  }
  const drc = await cli.exec(CODE_DRC);
  const pins = await cli.exec(CODE_PINS);
  const sheet = await capture(cli,target);
  const reference=plan?expectedLayout(plan):undefined;
  const layout = auditSheet(sheet,reference);
  const flow=auditFlow(sheet,reference,intent);
  const selection=checkSelection(sheet.parts,parts);
  const display=sheetDisplay(sheet,parts,reference);
  const incomplete=[...display.missing,...layout.missing,...flow.missing,...selection.missing];
  {
    try{
      await cli.requireDocument('schematic', target);
      const svg=await exportPage(cli,target);
      layout.svg=checkSvg(sheet.wires,svg);
      layout.page=verifyPage(sheet,reference,svg);
      if(!layout.svg.ok)incomplete.push('G14 导出 SVG 与回读线段分组、坐标或次数不符，核对同版图纸和坐标变换');
    }catch(error){
      incomplete.push('G14 同版 SVG 缺测 '+error.message);
    }
  }
  const blockers = [];
  if(display.issues.length)blockers.push("G12 必要标注隐藏、位号或显示值不符 "+display.issues.length);
  if(flow.issues.length)blockers.push('G14 模块局部连线或网标异常: '+flow.issues.length);
  if(selection.issues.length)blockers.push('G15 选型与现场属性冲突: '+selection.issues.length);
  const fields = ['Company', 'Drawed', 'Reviewed', 'Part Number', 'Version', 'Page Size'];
  const missing = fields.filter(key => !String(meta.page.fields[key]?.value ?? '').trim());
  if (meta.page.visible !== true || missing.length) blockers.push('G4 标题栏未显示或缺项: ' + missing.join(', '));
  const pageNames = meta.pages.map(page => String(page.name ?? '').trim());
  if (pageNames.some(name => !name) || new Set(pageNames).size !== pageNames.length ||
      (expectedPages !== undefined && meta.pages.length !== expectedPages)) blockers.push('G5 分页清单与意图不符');
  if (!pins.parts || !pins.pins) blockers.push('G2 未读到有效器件引脚');
  if (pins.floating.length) blockers.push('G2 疑似浮空脚: ' + pins.floating.length);
  const drcErrors = drc.groups.filter(group => ['error','fatalError'].includes(group.type)||classifySch(group.rule) === 'error');
  const conflicts=drc.groups.filter(g=>g.rule==='ATTRMATCHCODE');
  if(conflicts.length){
    const refs=new Set(conflicts.flatMap(g=>(g.affected??[]).map(p=>p.ref||p.id).filter(Boolean)));
    blockers.push('G15 器件标准化冲突 '+conflicts.length+' 组，核对供应商编号、型号、封装和实值 '+[...refs].join(', '));
  }
  if (drcErrors.length) blockers.push('DRC 错误级: ' + drcErrors.map(group => group.rule).join(', '));
  const geometryChecks = [
    ['G16 网标远离所属导线或对应错误引脚行',layout.wireDrawing.detached.length],
    ['G14 网名压自身导线',layout.wireDrawing.overprints.length],
    ['G14 同组重复描线',layout.wireDrawing.retraced.length],
    ['G8 图幅外文字或图元',layout.outside.length],
    ['G8 标题栏区内几何', layout.inTitle?.length],
    ['G8 标题压器件', layout.titleOnPart?.length],
    ['G8 器件本体重叠', layout.bodyOverlap.length],
    ['G9 旗标过近', layout.closeFlags?.length],
    ['G10 导线跨分区线或旗标贴线', (layout.crossing?.length ?? 0) + (layout.nearLine?.length ?? 0)],
    ['G10 导线穿过元件本体', layout.bodyCross.length],
    ['G11 同端点文字重复', layout.dupNames?.length],
    ['G12 文字包围盒疑似叠印', layout.textCollide],
    ['G12 标注压框', layout.textOnFrame.length],
    ['G12 标注压线', layout.textOnWire.length],
    ['G13 分区框未闭合', layout.openBoxes.length],
    ['G13 分区间距、标题与器件归属',layout.zoneIssues.length],
    ['G13 分区框布局异常', (layout.boxOverlap?.length ?? 0) + (layout.emptyBox?.length ?? 0) +
      (layout.orphanPart?.length ?? 0) + (layout.badTitle?.length ?? 0)],
  ];
  if (sheet.missing.length) blockers.push('G12 可见属性几何缺测: '+sheet.missing.length);

  if (layout.boxCount > 0 && layout.titleCount === 0) blockers.push('G8 有分区框但无功能标题');
  for (const [check, count] of geometryChecks) if (count > 0) blockers.push(check + ': ' + count);
  const multi=meta.pages.length>1;
  const actual=intent?await readNetlist(cli):null;
  const netlist = !intent?null:multi?comparePage(intent,actual,
    sheet.parts.flatMap(p=>p.pins.map(q=>p.ref+'.'+q.n))):compareNetlist(intent,actual);
  if (netlist && !netlist.ok) blockers.push('逐脚网表与意图不一致');
  await cli.requireDocument('schematic', target);
  const content=sheetContent(sheet,plan?.plan??plan,layout.wireDrawing.pinContacts);
  const change=await auditPage(sheet,undefined,allow);
  blockers.push(...(change.issues??[]));
  const system=!multi&&intent?systemReview(intent,projectProfile(),parts):null;
  if(system)blockers.push(...system.issues);
  const queue=multi?await recordPage(sheet,meta,blockers.length?'BLOCKED':incomplete.length?'INCOMPLETE':'OK'):undefined;
  return {content,change,system,queue,verdict: blockers.length ? 'FAIL' : incomplete.length ? 'INCOMPLETE' : multi?'SCHEMATIC-PAGE-PASS':'SCHEMATIC-AUTO-PASS',
    target,sessionId:sheet.sessionId,server:sheet.server,blockers,missing:incomplete,flow,selection,display,
    drc, pins, layout, meta, netlist, pending: [
      ...(selection.modelReview??[]).map(r=>'模型预检 '+r.ref+' '+r.status+' '+r.next),
      ...(selection.modelRemapped??[]).map(r=>'模型首件回读 '+r.ref),
      ...(selection.modelPending??[]).map(r=>'保留原料并补验 '+r.ref),
      ...content.pending,...(system?.pending??[]),
      ...(multi?['当前仅完成本页检查，所有页完成后用 sch-net-verify.mjs 合并逐页意图核全图']:[]),
      ...layout.wireDrawing.detours.map(w=>'复核长绕线 '+w.net),
      ...layout.wireDrawing.pinContacts.map(p=>'复核引脚文字与走线 '+p.text+' '+p.at),
      '逐脚核对真 NC 与封装',
      ...selection.unbound.map(p=>'未绑定供应商，核验采购范围 '+p.ref+' '+p.reason),
      '目视核对文字、图面与版面层级',
      ...(expectedPages === undefined ? ['与设计快照核对预期页数'] : []),
      ...(!netlist ? ['使用 --intent 进行逐脚网表比对'] : []),
    ] };
}

runMain(import.meta.url, async () => {
  const args = process.argv.slice(2);
  const value = flag => args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined;
  const path = value('--intent');
  const file=value('--layout');
  const records=value('--parts');
  const pages = args.includes('--pages') ? Number(value('--pages')) : undefined;
  if ((args.includes('--intent') && (!path || path.startsWith('--'))) ||
      (args.includes('--parts') && (!records || records.startsWith('--'))) ||
      (args.includes('--layout') && (!file || file.startsWith('--'))) ||
      (pages !== undefined && (!Number.isInteger(pages) || pages < 1))) {
    throw new Error('用法: node tools/sch-gate.mjs --layout <版式.json> --intent <json> --parts <选型.json> [--pages <正整数>]');
  }
  const plan=file?JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,'')):undefined;
  const parts=records?JSON.parse(readFileSync(records,'utf8').replace(/^\uFEFF/,'')):undefined;
  const report = await checkSchematic(await connect(), path ? readIntent(path) : undefined, pages,plan,parts,undefined,(value('--only-ids')??'').split(',').filter(Boolean));
  const {stageAction}=await import('../lib/task.mjs');
  const {workspace}=await import('../lib/workspace.mjs');
  const local=report.verdict==='SCHEMATIC-PAGE-PASS';
  const status=report.blockers.length?'BLOCKED':local||report.verdict==='SCHEMATIC-AUTO-PASS'?'OK':'INCOMPLETE';
  report.followUp=stageAction('schematic',{status,independent:report.queue?.independent,scope:local?'page':'schematic'},workspace.status());
  console.log(JSON.stringify(report, null, 2));
  return report.verdict==='INCOMPLETE' ? 2 : report.blockers.length ? 1 : 0;
});
