#!/usr/bin/env node
/**
 * 原理图布局自检（配合 schematic-drawing skill）
 * 检查：器件包围盒重叠、间距过小、不同网络的导线端点相撞/共线重叠
 * 用法：node tools/sch-lint.mjs
 * 退出码：0 无 error；1 有 error；2 连接不可用
 */
import process from 'node:process';

import { connect, runMain } from '../lib/eda.mjs';
import {checkWireDrawing} from '../lib/sch-wire-check.mjs';
import { capture } from '../lib/sch-capture.mjs';
import { shift, union } from '../lib/sch-visual.mjs';
const MIN_GAP = 40;
const BBOX_MARGIN = 6;
const EPS = 5;
const c = { reset: '\x1b[0m', bold: '\x1b[1m', dim: '\x1b[2m', red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m' };

function segsOf(w) {
  const L = w.line || [];
  const s = [];
  for (let i = 0; i + 3 < L.length; i += 2) s.push([L[i], L[i + 1], L[i + 2], L[i + 3]]);
  return s;
}

function overlapsBox(a, b) {
  return a.minx - BBOX_MARGIN < b.maxx + BBOX_MARGIN && b.minx - BBOX_MARGIN < a.maxx + BBOX_MARGIN
    && a.miny - BBOX_MARGIN < b.maxy + BBOX_MARGIN && b.miny - BBOX_MARGIN < a.maxy + BBOX_MARGIN;
}

function collinearOverlap(s1, s2) {
  const [x1, y1, x2, y2] = s1, [x3, y3, x4, y4] = s2;
  const h1 = y1 === y2, h2 = y3 === y4;
  const v1 = x1 === x2, v2 = x3 === x4;
  if (h1 && h2 && y1 === y3) {
    const a = [Math.min(x1, x2), Math.max(x1, x2)], b = [Math.min(x3, x4), Math.max(x3, x4)];
    return a[0] < b[1] - EPS && b[0] < a[1] - EPS;
  }
  if (v1 && v2 && x1 === x3) {
    const a = [Math.min(y1, y2), Math.max(y1, y2)], b = [Math.min(y3, y4), Math.max(y3, y4)];
    return a[0] < b[1] - EPS && b[0] < a[1] - EPS;
  }
  return false;
}

export async function main() {
  if (process.argv.includes('--selftest')) {
    let bad = 0;
    const eq = (name, got, want) => { if (got !== want) { console.log(`FAIL ${name}: got ${got} want ${want}`); bad++; } else console.log(`ok   ${name}`); };
    // 共线重叠：同 y、x 区间相交 → true
    eq('collinear-overlap-h', collinearOverlap([0, 100, 100, 100], [50, 100, 150, 100]), true);
    // 同 y 但不相交 → false
    eq('collinear-nohit-h', collinearOverlap([0, 100, 100, 100], [200, 100, 300, 100]), false);
    // 竖直线相交
    eq('collinear-overlap-v', collinearOverlap([40, 0, 40, 100], [40, 50, 40, 150]), true);
    // 一条横一条竖（交叉但不共线）→ false
    eq('cross-not-collinear', collinearOverlap([0, 50, 100, 50], [50, 0, 50, 100]), false);
    // 包围盒相交（取上次真实事故：R1 与 C1 只差 10）
    const R1 = { d: 'R1', x: 560, y: 180, minx: 540, maxx: 580, miny: 170, maxy: 190 };
    const C1 = { d: 'C1', x: 570, y: 180, minx: 550, maxx: 590, miny: 170, maxy: 190 };
    eq('bbox-overlap', overlapsBox(R1, C1), true);
    const C1far = { d: 'C1', x: 660, y: 180, minx: 640, maxx: 680, miny: 170, maxy: 190 };
    eq('bbox-clear', overlapsBox(R1, C1far), false);
    console.log(bad ? `\n${bad} 项失败` : '\n全部通过');
    process.exit(bad ? 1 : 0);
  }

  const cli = await connect();
  const sheet=await capture(cli);
  const {parts:items,wires,missing}=sheet;
  const parts=items.map(p=>{
    const [x,y]=p.at;
    const [minx,miny,maxx,maxy]=union([shift(p.body,p.at),...p.labels.map(a=>shift(a.box,p.at)),
      ...p.pins.map(q=>[q.x,q.y,q.x,q.y])]);
    return {d:p.ref,x,y,minx,miny,maxx,maxy};
  });
  const errors = [], warns = [];
  const drawing=checkWireDrawing(sheet);
  for(const a of drawing.overprints)errors.push('网名压自身导线 '+a.net+' @'+a.at);
  for(const a of drawing.retraced)errors.push('同组重复描线 '+a.net+' 整段 '+a.duplicates+' 局部 '+a.partial.length);
  for(const a of drawing.detours)warns.push('绕线复核 '+a.net+' 长度 '+a.length);
  for(const a of drawing.pinContacts)warns.push('引脚文字压线复核 '+a.text+' @'+a.at);
  if(missing.length) errors.push('可见属性缺测 '+missing.length+' 项');

  // 1. 包围盒重叠
  for (let i = 0; i < parts.length; i++) {
    for (let j = i + 1; j < parts.length; j++) {
      const a = parts[i], b = parts[j];
      if (overlapsBox(a, b)) errors.push(`器件重叠：${a.d} 与 ${b.d}（包围盒相交）`);
    }
  }

  // 2. 间距过小
  for (let i = 0; i < parts.length; i++) {
    for (let j = i + 1; j < parts.length; j++) {
      const a = parts[i], b = parts[j];
      const dist = Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
      if (dist < MIN_GAP && !overlapsBox(a, b)) warns.push(`间距过小：${a.d}—${b.d} 仅 ${dist}（建议 ≥${MIN_GAP}）`);
    }
  }

  // 3. 导线几何冲突（共线重叠 / T 型误连），双向对称检查
  // 跳过规则：两线同名且网名非空 = 合法合并；无名线也参与检查（电源/地桩线）
  for (let i = 0; i < wires.length; i++) {
    for (let j = i + 1; j < wires.length; j++) {
      const wa = wires[i], wb = wires[j];
      if (wa.id===wb.id || (wa.net && wb.net && wa.net === wb.net)) continue;   // 同组、同网合并不算
      for (const s1 of segsOf(wa)) {
        for (const s2 of segsOf(wb)) {
          if (collinearOverlap(s1, s2)) errors.push(`导线共线重叠：${wa.net || '?'} ↔ ${wb.net || '?'} 段 (${s1}) / (${s2})`);
          const pts1 = [[s1[0], s1[1]], [s1[2], s1[3]]];
          const pts2 = [[s2[0], s2[1]], [s2[2], s2[3]]];
          const onSeg = (px, py, s) =>
            (s[0] === s[2] && px === s[0] && py >= Math.min(s[1], s[3]) && py <= Math.max(s[1], s[3]))
            || (s[1] === s[3] && py === s[1] && px >= Math.min(s[0], s[2]) && px <= Math.max(s[0], s[2]));
          for (const [px, py] of pts1) {
            if (onSeg(px, py, s2)) errors.push(`端点误连：${wa.net || '?'} 的端点 (${px},${py}) 落在 ${wb.net || '?'} 的线上`);
          }
          for (const [px, py] of pts2) {
            if (onSeg(px, py, s1)) errors.push(`端点误连：${wb.net || '?'} 的端点 (${px},${py}) 落在 ${wa.net || '?'} 的线上`);
          }
        }
      }
    }
  }

  console.log('');
  console.log(c.bold + '原理图布局自检' + c.reset);
  console.log('─'.repeat(64));
  console.log(`器件 ${parts.length} 个 ｜ 导线 ${wires.length} 根`);
  console.log('─'.repeat(64));
  const uniq = (arr) => [...new Set(arr)];
  const E = uniq(errors), W = uniq(warns);
  if (E.length) { console.log(c.bold + '错误' + c.reset); for (const e of E) console.log(` ${c.red}✘${c.reset} ${e}`); }
  if (W.length) { console.log(c.bold + '警告' + c.reset); for (const w of W) console.log(` ${c.yellow}!${c.reset} ${w}`); }
  if (!E.length && !W.length) console.log(`${c.green}✔ 未发现重叠、间距问题和导线相撞${c.reset}`);
  console.log('');
  console.log(E.length ? `${c.red}${c.bold}结论：不通过${c.reset}（${E.length} 错误 / ${W.length} 警告）` : `${c.green}${c.bold}结论：通过${c.reset}（${W.length} 警告）`);
  console.log('');
  return missing.length ? 2 : E.length ? 1 : 0;
}

runMain(import.meta.url, main);
