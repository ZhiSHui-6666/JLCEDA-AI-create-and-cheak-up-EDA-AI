import {netlistCode} from '../lib/live-scope.mjs';
import {readFileSync} from '../lib/workspace.mjs';
import { connect, runMain } from "../lib/eda.mjs";

export function readIntent(path) {
  const intent = JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
  if (!intent || typeof intent !== "object" || Array.isArray(intent) || !Object.keys(intent).length ||
      Object.entries(intent).some(([pin, net]) => !/^[^.]+\.[^.]+$/.test(pin) ||
        (net !== null && (typeof net !== "string" || !net.trim() || net.trim() !== net || net.startsWith("$"))))) {
    throw new Error("引脚意图须为 { 位号.脚号: 网络名或 null }，null 表示显式 NC");
  }
  return intent;
}

export async function readNetlist(cli) {
  const actual = await cli.exec(netlistCode);
  if (!actual || !Object.keys(actual).length) throw new Error("原理图网表没有可比对的引脚");
  return actual;
}

// The EDA netlist can include other sheets. The current canvas determines editable pins.
export function comparePage(intent, actual, pins, before){
  const keys=new Set(pins);
  if(!keys.size||keys.size!==pins.length)throw Error('当前页缺少唯一的物理脚号');
  const local=Object.fromEntries(Object.entries(actual).filter(([k])=>keys.has(k)));
  const result=compareNetlist(intent,local);
  for(const key of keys)if(!Object.hasOwn(intent,key))result.mismatch.push({pin:key,unplanned:true});
  for(const key of Object.keys(intent))if(!keys.has(key))result.mismatch.push({pin:key,foreign:true});
  if(before){
    for(const key of new Set([...Object.keys(before),...Object.keys(actual)])){
      if(!keys.has(key)&&(Object.hasOwn(before,key)!==Object.hasOwn(actual,key)||actual[key]!==before[key]))
        result.mismatch.push({pin:key,otherPageChanged:true,expected:before[key],actual:actual[key]});
    }
  }
  return {...result,ok:!result.mismatch.length,scope:'page',projectCheckPending:true};
}
export function mergeIntents(inputs){
  const intent={};
  for(const page of inputs)for(const [pin,net] of Object.entries(page)){
    if(Object.hasOwn(intent,pin))throw Error('跨页引脚重复，核实多单元和位号 '+pin);
    intent[pin]=net;
  }
  return intent;
}
export function compareNetlist(intent, actual) {
  const mismatch = [];
  const ncWithoutNetlistEntry = [];
  for (const [pin, expected] of Object.entries(intent)) {
    if (expected === null && !Object.hasOwn(actual, pin)) {
      ncWithoutNetlistEntry.push(pin);
      continue;
    }
    if (!Object.hasOwn(actual, pin) || actual[pin] !== expected) {
      mismatch.push({ pin, expected, actual: actual[pin] ?? null, missing: !Object.hasOwn(actual, pin) });
    }
  }
  for (const [pin, actualNet] of Object.entries(actual)) {
    if (!Object.hasOwn(intent, pin) && actualNet !== null) mismatch.push({ pin, unexpected: true, actual: actualNet });
  }
  return { ok: mismatch.length === 0, mismatch, ncWithoutNetlistEntry,
    intendedPins: Object.keys(intent).length, actualPins: Object.keys(actual).length };
}

import {pageLinks,systemReview,projectProfile} from '../lib/design-audit.mjs';
import {stageAction} from '../lib/task.mjs';
import {workspace as currentWorkspace} from '../lib/workspace.mjs';
runMain(import.meta.url, async () => {
  const input = process.argv[2];
  if (!input) throw new Error("用法: node tools/sch-net-verify.mjs <intent.json>");
  const args=process.argv.slice(2),flag=args.indexOf('--review');
  const load=f=>JSON.parse(readFileSync(f,'utf8').replace(/^\uFEFF/,''));
  const review=flag>=0?load(args.splice(flag,2)[1]):null;
  const pages=args.map(readIntent);
  const intent=mergeIntents(pages);
  const cli = await connect();
  const target = await cli.requireDocument("schematic");
  await cli.waitConsistent();
  const result = compareNetlist(intent, await readNetlist(cli));
  await cli.requireDocument("schematic", target);
  result.system=systemReview(intent,projectProfile());
  result.crossPage=pageLinks(pages);
  result.netlistMatched=result.ok;
  result.ok=result.ok&&!result.system.issues.length;
  const checks=review?.gates?.map(load)??[];
  const ids=new Set(checks.map(g=>g.target?.documentId));
  const verified=result.ok&&!result.system.pending.length&&checks.length>0&&ids.size===checks.length&&
    review?.visual?.trim()&&review?.drc?.trim()&&checks.every(g=>g.sessionId===cli.session.sessionId&&
      g.target.projectId===target.projectId&&g.meta?.pages?.length===ids.size&&g.meta.pages.every(p=>ids.has(p.id))&&
      ['SCHEMATIC-PAGE-PASS','SCHEMATIC-AUTO-PASS'].includes(g.verdict)&&g.netlist?.ok&&g.change?.status==='OK');
  result.reviewVerified=!!verified;
  const followUp=stageAction('schematic',{status:!result.ok?'BLOCKED':result.system.pending.length?'INCOMPLETE':'OK',verified:!!verified},currentWorkspace.status());
  console.log(JSON.stringify({ target, ...result,followUp }, null, 2));
  return !result.ok?1:result.system.pending.length||review&&!verified?2:0;
});
