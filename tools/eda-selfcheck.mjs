#!/usr/bin/env node
/**
 * 立创EDA 绘图自查脚本
 * 用法：
 *   node tools/eda-selfcheck.mjs            # 完整自查（原理图或 PCB，自动判断）
 *   node tools/eda-selfcheck.mjs --status   # 查看 CLI 会话与活动文档
 *   node tools/eda-selfcheck.mjs --json     # 输出原始 JSON
 * 退出码：0 = 无 error 级问题；1 = 有 error；2 = 连接不可用
 */
import process from 'node:process';
import {configConflict} from '../lib/eda.mjs';
import {identityCode} from '../lib/live-scope.mjs';
import {readFileSync} from '../lib/workspace.mjs';
import {decideStack} from '../lib/pcb-stack.mjs';
import { classifySch } from './drc-severity.mjs';
import { inspectLayers,readLayerFacts } from '../lib/pcb-layers.mjs';
import { ratlines, drcReport, drcSummary } from '../lib/pcb-checks.mjs';

import { connect, runMain } from '../lib/eda.mjs';
const wantStatus = process.argv.includes('--status');
const wantJson = process.argv.includes('--json');
const c = { reset: '\x1b[0m', bold: '\x1b[1m', red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m' };

const header = `
const out = { project: null, doc: null, stats: {}, checks: [], issues: [] };
const add = (sev, code, msg) => out.issues.push({ sev, code, msg });
const run = async (name, fn) => {
  try { const r = await fn(); out.checks.push({ name, pass: true, detail: r === undefined ? null : r }); return r; }
  catch (e) { out.checks.push({ name, pass: false, detail: String(e && e.message ? e.message : e) }); return undefined; }
};

out.project = await run('读取当前工程', async () => {
  const p = await eda.dmt_Project.getCurrentProjectInfo();
  return p ? (p.friendlyName || p.name || p.uuid || 'unnamed') : null;
});
if (!out.project) add('error', 'NO_PROJECT', '当前没有打开工程，无法绘图或自查');

const doc = await run('读取当前文档', async () => {
  const d = await eda.dmt_SelectControl.getCurrentDocumentInfo();
  return d ? { type: d.documentType, name: d.name || d.title || d.uuid || '' } : null;
});
out.doc = doc || null;
const docType = typeof doc === 'object' && doc !== null ? doc.type : undefined;
out.stats.docType = docType;

const isSch = docType === EDMT_EditorDocumentType.SCHEMATIC_PAGE;
const isPcb = docType === EDMT_EditorDocumentType.PCB;
if (!isSch && !isPcb) add('error', 'DOC_TYPE', '当前文档不是原理图页(1)也不是PCB(3)，无法自查（当前=' + docType + '）');

`;
const schematicChecks=`
if (isSch) {
  const compCount = await run('枚举原理图器件', async () => {
    const list = (await eda.sch_PrimitiveComponent.getAll()) || [];
    return list.filter((x) => x.componentType !== 'sheet' && x.componentType !== 'netport' && x.componentType !== 'netflag').length;
  });
  out.stats.components = compCount || 0;
  if (out.stats.components === 0) add('warn', 'NO_COMPONENTS', '原理图上没有器件');

  await run('检查位号', async () => {
    const list = (await eda.sch_PrimitiveComponent.getAll()) || [];
    const parts = list.filter((x) => x.componentType !== 'sheet' && x.componentType !== 'netport' && x.componentType !== 'netflag');
    const seen = {};
    let noDesignator = 0;
    for (const item of parts) {
      const d = item && (item.designator || item.name);
      if (!d || d.indexOf('?') >= 0) { noDesignator += 1; continue; }
      seen[d] = (seen[d] || 0) + 1;
    }
    const dup = Object.keys(seen).filter((k) => seen[k] > 1);
    if (dup.length) add('error', 'DUP_DESIGNATOR', '位号重复: ' + dup.join(', '));
    if (noDesignator) add('warn', 'NO_DESIGNATOR', noDesignator + ' 个器件未编号');
    return '重复 ' + dup.length + ' / 未编号 ' + noDesignator;
  });

  const wireCount = await run('枚举原理图导线', async () => ((await eda.sch_PrimitiveWire.getAll()) || []).length);
  out.stats.wires = wireCount || 0;

  const netCount = await run('枚举原理图网络', async () => ((await eda.sch_Net.getAllNets()) || []).length);
  out.stats.nets = netCount || 0;
  if (out.stats.nets === 0 && out.stats.wires === 0) add('warn', 'NO_NETS', '原理图上没有任何连线');

  await run('原理图 DRC', async () => {
    const v = await eda.sch_Drc.check(true, false, true);
    if (Array.isArray(v)) {
      const by = {};
      // payload 跑在编辑器里，拿不到 Node 侧的 drc-severity；原样回传，由 Node 分级
      out.stats.drcRaw = v.map((it) => ({ rule: String(it.rule || it.name || '?') }));
      for (const it of out.stats.drcRaw) by[it.rule] = (by[it.rule] || 0) + 1;
      return v.length + ' 项 (' + Object.keys(by).map((k) => k + ':' + by[k]).join(', ') + ')';
    }
    if (v === false) add('error', 'SCH_DRC', '原理图 DRC 未通过');
    return String(v);
  });
}

`;
const boardChecks=`
if (isPcb) {
  const compCount = await run('枚举PCB器件', async () => {
    const list = (await eda.pcb_PrimitiveComponent.getAll()) || [];
    return list.filter((x) => x.componentType !== 'sheet' && x.componentType !== 'netport').length;
  });
  out.stats.components = compCount || 0;
  if (out.stats.components === 0) add('error', 'NO_COMPONENTS', 'PCB 上没有器件');

  out.stats.pads = (await run('枚举焊盘', async () => ((await eda.pcb_PrimitivePad.getAll()) || []).length)) || 0;
  out.stats.vias = (await run('枚举过孔', async () => ((await eda.pcb_PrimitiveVia.getAll()) || []).length)) || 0;
  const trackCount = await run('枚举走线', async () => ((await eda.pcb_PrimitiveLine.getAll()) || []).length);
  out.stats.tracks = trackCount || 0;

  const netCount = await run('枚举PCB网络', async () => ((await eda.pcb_Net.getAllNets()) || []).length);
  out.stats.nets = netCount || 0;

  await run('检查空网络走线', async () => {
    const tracks = (await eda.pcb_PrimitiveLine.getAll()) || [];
    const noNet = tracks.filter((t) => !t || !t.getState_Net()).length;
    if (noNet) add('warn', 'TRACK_NO_NET', noNet + ' 段走线没有网络名');
    return noNet;
  });

  await run('核对实际 PCB 飞线', async () => {
    const rats = await (${ratlines.toString()})(eda.pcb_Document);
    const names = [...new Set(rats.items.map(item=>item.net))];
    out.stats.ratlines = rats.total;
    out.stats.unrouted = names.length;
    if(rats.total) add('error','UNROUTED',rats.total+' 条飞线，涉及 '+names.slice(0,10).join(', '));
    return rats.total;
  });
  await run('PCB DRC', async () => {
    const counts = (${drcReport.toString()})(await eda.pcb_Drc.checkDetailed({includeGroups:true}),${drcSummary.toString()});
    out.stats.pcbDrc=counts;
    for(const msg of counts.missing)add('error','PCB_DRC_INCOMPLETE',msg);
    for(const item of counts.det) add('error','PCB_DRC',item);
    return counts.missing.length?'缺测 '+counts.totalCount:counts.det.join(', ') || '0';
  });
}

`;
const summary=`
out.summary = {
  errors: out.issues.filter((i) => i.sev === 'error').length,
  warns: out.issues.filter((i) => i.sev === 'warn').length,
};
return JSON.stringify(out);
`;

function line(ch = '─', n = 64) { return ch.repeat(n); }

function render(report) {
  const { project, doc, stats, checks = [], issues = [], summary } = report;
  console.log('');
  console.log(c.bold + '立创EDA 绘图自查报告' + c.reset);
  console.log(line());
  console.log(`工程      ${project || c.red + '（未打开）' + c.reset}`);
  const typeName = { 1: '原理图页', 3: 'PCB' }[stats?.docType] ?? `未知(${stats?.docType})`;
  console.log(`文档      ${doc?.name || '-'}  [${typeName}]`);

  if (stats?.docType === 1) {
    console.log(`器件      ${stats.components ?? 0} 个  导线 ${stats.wires ?? 0} 根  网络 ${stats.nets ?? 0} 个`);
  } else if (stats?.docType === 3) {
    console.log(`器件      ${stats.components ?? 0} 个  焊盘 ${stats.pads ?? 0}  过孔 ${stats.vias ?? 0}  走线 ${stats.tracks ?? 0} 段  网络 ${stats.nets ?? 0} 个`);
    if (stats.unrouted !== undefined) console.log(`未布线     ${stats.unrouted} 个网络`);
  }
  console.log(line());

  console.log(c.bold + '检查项' + c.reset);
  for (const chk of checks) {
    const mark = chk.pass === true ? `${c.green}✔${c.reset}` : `${c.red}✘${c.reset}`;
    let detail = '';
    if (chk.detail !== null && chk.detail !== undefined) {
      const text = typeof chk.detail === 'string' ? chk.detail : JSON.stringify(chk.detail);
      detail = `  ${c.dim}${String(text).slice(0, 70)}${c.reset}`;
    }
    console.log(` ${mark} ${chk.name}${detail}`);
  }

  if (issues.length) {
    console.log('');
    console.log(c.bold + '问题' + c.reset);
    for (const i of issues) {
      const tag = i.sev === 'error' ? `${c.red}[错误]${c.reset}` : `${c.yellow}[警告]${c.reset}`;
      console.log(` ${tag} ${i.code}  ${i.msg}`);
    }
  }

  console.log('');
  const errs = summary?.errors ?? 0;
  const warns = summary?.warns ?? 0;
  const verdict = errs === 0
    ? `${c.green}${c.bold}结论：通过${c.reset}${warns ? `（${warns} 项警告需逐条说明）` : ''}`
    : `${c.red}${c.bold}结论：未通过${c.reset}（${errs} 项错误，${warns} 项警告）`;
  console.log(verdict);
  console.log('');
  return errs;
}

export async function main() {
  const cli = await connect();
  if (wantStatus) {
    const target=await cli.exec(identityCode);
    const conflict=configConflict(target);
    console.log(JSON.stringify({ sessionId: cli.session.sessionId, server: cli.server, ...target,conflict }, null, 2));
    return conflict?2:0;
  }
  const target=await cli.requireDocument();
  if (target.kind === 'schematic') await cli.waitConsistent();
  const raw = await cli.exec(header+(target.kind==='pcb'?boardChecks:schematicChecks)+summary);
  const report = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if(target.kind==='pcb'){
    const board=await cli.exec('return await ('+readLayerFacts.toString()+')(eda);');
    const pos=process.argv.indexOf('--stack');
    if(pos!==-1&&!process.argv[pos+1])throw Error('--stack 需要层数决策文件');
    board.target=target;
    const review=pos===-1?inspectLayers(board,{}, {partial:true}):
      decideStack(JSON.parse(readFileSync(process.argv[pos+1],'utf8').replace(/^\uFEFF/,'')),board,{partial:true});
    report.stats.layers=review;
    for(const msg of review.issues)report.issues.push({sev:'error',code:'PCB_LAYER_CONFLICT',msg});
    for(const msg of [...review.missing,...review.warnings])report.issues.push({sev:'warn',code:'PCB_LAYER_REVIEW',msg});
    report.summary={errors:report.issues.filter(i=>i.sev==='error').length,warns:report.issues.filter(i=>i.sev==='warn').length};
    report.target=target;report.server=cli.server;report.sessionId=cli.session.sessionId;
    if(review.missing.length&&!report.summary.errors){
      console.log(JSON.stringify({...report,verdict:'INCOMPLETE'},null,2));
      await cli.requireDocument(target.kind,target);
      return 2;
    }
  }
  await cli.requireDocument(target.kind, target);
  if (report.checks.some(check => !check.pass)) {
    throw new Error('自查缺测: ' + report.checks.filter(check => !check.pass).map(check => check.name).join(', '));
  }

  // 原理图 DRC 分级：在 Node 侧用 drc-severity 单一真源
  const rawDrc = (report.stats && report.stats.drcRaw) || [];
  if (rawDrc.length) {
    const byRule = {};
    for (const it of rawDrc) byRule[it.rule] = (byRule[it.rule] || 0) + 1;
    report.issues = report.issues || [];
    for (const rule of Object.keys(byRule)) {
      const sev = classifySch(rule);
      if (sev === 'error') report.issues.push({ sev: 'error', code: 'SCH_DRC', msg: 'error/' + rule + ' x' + byRule[rule] });
      else report.issues.push({ sev: 'warn', code: 'SCH_DRC_WARN', msg: 'warn/' + rule + ' x' + byRule[rule] });
    }
    report.summary = {
      errors: report.issues.filter((i) => i.sev === 'error').length,
      warns: report.issues.filter((i) => i.sev === 'warn').length,
    };
  }

  if (wantJson) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    render(report);
  }
  return (report.summary?.errors ?? 1) === 0 ? 0 : 1;
}

runMain(import.meta.url, main);
