#!/usr/bin/env node
import {readFileSync, writeFileSync, inputPath, outputPath} from '../lib/workspace.mjs';
import {selectLibrary} from './module-library.mjs';
import {existsSync, mkdirSync} from 'node:fs';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { connect, runMain } from '../lib/eda.mjs';
import {withTitle,verifyPage} from '../lib/sch-page.mjs';
import {auditPage,sheetContent} from '../lib/design-audit.mjs';
import { capture } from '../lib/sch-capture.mjs';
import { auditSheet, frameIssues } from '../lib/sch-visual.mjs';
import {canvasWires,checkSvg} from '../lib/sch-wire-check.mjs';
import { auditFlow } from '../lib/sch-flow.mjs';
import {displayAudit,sheetDisplay} from '../lib/sch-display.mjs';
import { checkSelection } from '../lib/sch-selection.mjs';
import { readIntent } from './sch-net-verify.mjs';
import { preflight, checkLayout, expectedLayout, fromSnapshot, planLayout, svgPreview } from '../lib/sch-layout.mjs';

const root=selectLibrary().folder;
const read=file=>JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''));
const lower=s=>String(s).trim().toLowerCase();
const write=(name,content)=>{
  mkdirSync(dirname(outputPath(name)),{recursive:true});
  writeFileSync(name,content,{flag:'wx'});
};
const save=(name,data)=>write(name,JSON.stringify(data,null,2)+'\n');
function index(folder=root){
  const f=new URL('index.json',folder);
  const rows=existsSync(inputPath(f))&&read(f).schematics;
  if(!rows)throw Error('请先运行 python -X utf8 tools/learn.py');
  return rows;
}

export function searchLayouts(q='',limit=3,rows=index()){
  const words=lower(q).split(/\s+/).filter(Boolean),unique=new Map();
  for(const r of rows){
    const key=r.family+r.content;
    const score=words.map(w=>lower(r.family)===w?12:lower(r.title).includes(w)?8:
      r.chips.some(c=>lower(c).includes(w))?7:lower(r.projectModule).includes(w)?2:0);
    if(score.includes(0)||unique.has(key)) continue;
    unique.set(key,{r,score:score.reduce((a,b)=>a+b,0)});
  }
  return {matches:unique.size,evidence:rows[0]?.evidence??'source-only',layouts:[...unique.values()].sort((a,b)=>
    b.score-a.score||a.r.conflicts.length-b.r.conflicts.length||a.r.title.localeCompare(b.r.title,'zh-CN'))
    .slice(0,limit).map(({r})=>({title:r.title,id:r.id,main:r.chips.slice(0,6),...r.stats,identityWarnings:r.conflicts.length}))};
}

export function lookup(name,folder=root){
  if(!name) throw Error('缺少模块或版式号');
  const rows=index(folder).filter(r=>[r.id,r.title,r.family].some(v=>lower(v)===lower(name)));
  if(new Set(rows.map(r=>r.family+r.content)).size!==1) throw Error('未找到唯一版式，用 search 后指定完整模块版式名或编号');
  const card=rows[0];
  if(!/^sch-[a-f0-9]{10}-[a-f0-9]{10}$/.test(card.id)) throw Error('版式编号无效');
  const page=read(new URL(card.id+'.json',folder));
  if(page.unit!=='10mil'||page.doc!==card.doc||page.parts.length!==card.stats.parts) throw Error('版式文件与索引不一致');
  return {card,page};
}
export function focus({card,page},ref,limit=8){
  const info={title:card.title,id:card.id,unit:page.unit,evidence:card.evidence};
  if(!ref) return {...info,stats:card.stats,conflicts:card.conflicts.length,
    anchors:page.parts.filter(p=>/^(U|IC|MCU|CPU|J|CN)\d/i.test(p.key)).slice(0,limit).map(p=>[p.key,p.model,p.pos]),
    keys:page.parts.slice(0,limit).map(p=>p.key)};
  const p=page.parts.find(p=>p.key===ref);
  if(!p)throw Error('位号缺失或为多单元符号，请查看 anchors 并使用完整键');
  const rel=([x,y])=>[x-p.pos[0],y-p.pos[1]].map(n=>Math.round(n*1000)/1000);
  const byDistance=(a,b)=>Math.hypot(...rel(a.pos))-Math.hypot(...rel(b.pos));
  const around=page.parts.filter(q=>q!==p).sort(byDistance).slice(0,limit);
  const links=page.wires.flatMap(w=>w.segments.map(s=>({net:w.net,a:rel(s),b:rel(s.slice(2))})));
  const dist=s=>Math.min(Math.hypot(...s.a),Math.hypot(...s.b));
  return {...info,anchor:p,neighbors:around.map(q=>({key:q.key,model:q.model,offset:rel(q.pos),angle:q.angle,mirror:q.mirror,
    identityConflict:q.identityConflict,labels:q.labels.slice(0,3)})),
    flags:page.flags.sort(byDistance).slice(0,limit).map(q=>({net:q.name,offset:rel(q.pos),angle:q.angle})),
    segments:links.sort((a,b)=>dist(a)-dist(b)).slice(0,limit),
    note:'相邻几何按原点距离选取，非电气归属。按当前实库引脚和目标网表复核。'};
}

export function draft(sheet){
  const names=new Set();
  const parts=sheet.parts.map(p=>{
    let ref=p.ref,i=1;
    while(names.has(ref))ref=p.ref+'#'+(++i);
    names.add(ref);
    return {ref,id:p.id,at:p.at,body:p.body,labels:p.labels,angle:p.angle,mirror:p.mirror,
      pinNumbers:p.pins.map(q=>q.n),pinSides:p.pins.map(q=>q.side),
      pins:p.pins.map(q=>[q.x-p.at[0],q.y-p.at[1]])};
  });
  return {unit:'10mil',area:[0,0,sheet.width,sheet.height],keepouts:[[sheet.width*.7,0,sheet.width,sheet.height*.25]],
    blocks:[{name:'待分区模块',parts}],origin:{target:sheet.target,sessionId:sheet.sessionId,captured:sheet.captured,
      wires:sheet.wires.length,missing:sheet.missing}};
}

runMain(import.meta.url,async()=>{
  if(process.argv.includes('--help')||process.argv.length===2){
    console.log(`node tools/sch-layout.mjs
  search <模块或型号> [--limit 3] [--demo | --public]
  focus <版式全名或编号> [来源位号] [--limit 8]
  plan <输入.json> [--template 当前页.svg] [--parts 选型.json] --out <方案.json> [--intent <意图.json>] [--svg <预览.svg>] [--reflow]
  check <方案或现场.json> [--layout <目标方案.json>] [--svg <现场导出.svg>] [--intent <意图.json>] [--parts <选型.json>] [--out <诊断.json>]
  parts <现场.json> --parts <选型.json> [--partial]
  score <方案.json> [--limit 3]
  repair <完整方案.json> --only auto|C1,R2 [--snapshot <现场.json>] --out <修复.json> [--svg <修复.svg>]
  capture --out <现场.json> [--draft <试排草稿.json>] [--layout 方案.json --intent 意图.json --parts 选型.json] [--partial]
仅 capture 连接 EDA，所有模式均不写入工程。参见 docs/schematic-layout.md。`);
    return 0;
  }
  const {positionals:[mode,arg,ref],values:v}=parseArgs({allowPositionals:true,options:{
    limit:{type:'string'},out:{type:'string'},svg:{type:'string'},only:{type:'string'},draft:{type:'string'},
    template:{type:'string'},intent:{type:'string'},parts:{type:'string'},partial:{type:'boolean'},
    layout:{type:'string'},snapshot:{type:'string'},reflow:{type:'boolean'},demo:{type:'boolean'},public:{type:'boolean'}}});
  if(v.intent&&!['capture','plan','check','repair','score'].includes(mode)||v.parts&&!['capture','plan','repair','score','check','parts'].includes(mode)||
    v.partial&&!['capture','parts'].includes(mode)||v.reflow&&mode!=='plan'||v.layout&&!['capture','check','parts'].includes(mode)||v.snapshot&&mode!=='repair')
    throw Error('参数与操作不匹配，参见 --help');
  const limit=Number(v.limit??(mode==='search'?3:8));
  if(!Number.isInteger(limit)||limit<1||limit>50)throw Error('limit 范围 1..50');
  const print=x=>console.log(JSON.stringify(x,null,2));
  const {folder,dataset,synthetic}=selectLibrary(v);
  if(mode==='search'){
    print({dataset,synthetic,
      ...searchLayouts(arg,limit,index(folder))});return 0;
  }
  if(mode==='focus'){print(focus(lookup(arg,folder),ref,limit));return 0}
  if(mode==='capture'){
    if(!v.out)throw Error('capture 需用 --out 指定新的现场快照文件');
    const cli=await connect(),sheet=await capture(cli);
    sheet.change=await auditPage(sheet,undefined,(v.only??'').split(',').filter(Boolean));
    save(v.out,sheet);
    if(sheet.change.issues?.length){print(sheet.change);return 1}
    if(v.draft)save(v.draft,draft(sheet));
    let gate;
    if(!v.partial&&(sheet.wires.length||v.intent||v.layout)){
      const {savedGate}=await import('../lib/autonomy.mjs');
      gate=await savedGate('schematic',async()=>{
        const {checkSchematic}=await import('./sch-gate.mjs');
        return checkSchematic(cli,v.intent?readIntent(v.intent):undefined,undefined,
          v.layout?read(v.layout):undefined,v.parts?read(v.parts):undefined,sheet.target);
      },sheet.target);
      delete gate.saved;
    }
    print({gate,target:sheet.target,session:sheet.sessionId,parts:sheet.parts.length,wires:new Set(sheet.wires.map(w=>w.id)).size,segments:sheet.wires.length,
      missing:sheet.missing.length,out:v.out,draft:v.draft});
    if(gate&&gate.status!=='OK')return gate.status==='BLOCKED'?1:2;
    return sheet.missing.length?2:0;
  }
  if(mode==='parts'){
    if(!arg||!v.parts)throw Error('parts 需要现场快照和 --parts 选型文件');
    const sheet=read(arg);
    if(!sheet.target||!sheet.parts?.length)throw Error('缺少采集目标或器件');
    const result=checkSelection(sheet.parts,read(v.parts),{partial:v.partial});
    const display=sheetDisplay(sheet,read(v.parts),v.layout?expectedLayout(read(v.layout)):undefined);
    result.issues.push(...display.issues);
    result.missing.push(...display.missing);
    print({target:sheet.target,partial:!!v.partial,...result});
    return result.issues.length?1:result.missing.length?2:0;
  }
  if(!['plan','repair','check','score'].includes(mode)||!arg)throw Error('使用 search | focus | capture | plan | check | repair | score');
  const input=read(arg);
  const intent=v.intent?readIntent(v.intent):undefined;
  let data=input.plan??input;
  if(mode==='plan'&&v.template&&!v.parts)throw Error('现场试排须提供 --parts 预留位号和实值');
  if(v.template){
    if(mode!=='plan')throw Error('--template 限初次试排');
    data=withTitle(data,readFileSync(v.template,'utf8'));
  }
  if(!['check','score'].includes(mode)&&!v.out)throw Error('请用 --out 指定新的方案文件');
  if(mode==='check'&&input.target){
    const plan=v.layout?expectedLayout(read(v.layout)):undefined;
    if(!input.wireFormat)input.wires=canvasWires(input.wires);
    const report=auditSheet(input,plan);
    if(v.svg){
      const svg=readFileSync(v.svg,'utf8');
      report.svg=checkSvg(input.wires,svg);
      try{report.page=verifyPage(input,plan,svg)}catch(e){report.missing.push(e.message)}
      if(!report.svg.ok)report.missing.push('SVG 与回读线段分组或坐标不符，重新采集并确认格式');
    }
    if(intent)report.flow=auditFlow(input,plan,intent);
    if(v.parts)report.selection=checkSelection(input.parts,read(v.parts));
    const keys=['crossing','nearLine','dupNames','closeFlags','titleOnPart','inTitle','boxOverlap','emptyBox',
      'orphanPart','badTitle','collision','bodyCross','bodyOverlap','textOnFrame','textOnWire','openBoxes','outside'];
    const issues=[...report.zoneIssues,...keys.flatMap(k=>report[k].map(detail=>({code:k,detail})))];
    const drawing=report.wireDrawing;
    for(const k of ['overprints','retraced','detached'])for(const detail of drawing[k])issues.push({code:k,detail});
    report.display=sheetDisplay(input,v.parts?read(v.parts):undefined,plan);
    for(const extra of [report.flow,report.selection,report.display])if(extra){
      report.missing.push(...extra.missing);
      issues.push(...extra.issues.map(item=>({code:item.code??'选型属性不一致',...item})));
    }
    if(report.boxCount&&!report.titleCount)issues.push({code:'缺少分区标题'});
    const verdict=report.missing.length?'INCOMPLETE':issues.length?'FAIL':intent?'SIGNAL-GEOMETRY-PASS':'GEOMETRY-PASS';
    if(v.out)save(v.out,{...report,verdict,target:input.target,sessionId:input.sessionId,server:input.server,captured:input.captured,issues});
    print({source:'capture',verdict,page:report.page,svg:report.svg,wireDrawing:{groups:drawing.groups,detached:drawing.detached.length,overprints:drawing.overprints.length,
      retraced:drawing.retraced.length,detours:drawing.detours.length,pinContacts:drawing.pinContacts.length},count:issues.length,issues:issues.slice(0,limit),missing:report.missing.slice(0,limit),flow:report.flow?.blocks,warnings:report.flow?.warnings.slice(0,limit),estimated:report.estimatedNetLabels.length});
    return report.missing.length?2:issues.length?1:0;
  }
  if(mode==='check'&&v.svg)throw Error('check --svg 需要现场快照');
  if(v.parts&&!v.snapshot){
    const titles=new Map(data.blocks.flatMap(b=>b.parts.map(p=>[p.id??p.ref,b.name])));
    const d=displayAudit(data.blocks.flatMap(b=>b.parts),read(v.parts),titles);
    if(d.issues.length||d.missing.length){print({verdict:'DISPLAY-BLOCKED',...d});return d.issues.length?1:2}
  }
  if(v.layout)throw Error('--layout 需搭配现场快照使用');
  if(data.origin?.missing?.length)throw Error('可见属性缺测，需补测后再试排');
  if(mode==='check'||mode==='score'){
    const report=checkLayout(data);
    report.content=sheetContent(null,data);
    if(intent){
      const route=preflight(expectedLayout(data),intent);
      report.issues.push(...route.issues);
      report.warnings.push(...route.warnings);
      if(route.missing.length)throw Error('信号试排缺测 '+JSON.stringify(route.missing));
      report.signalGroups=route.groups.length;
    }
    if(v.out)save(v.out,report);
    print({...report,warnings:report.warnings.slice(0,limit),count:report.issues.length,issues:report.issues.slice(0,limit),scores:input.scores?.slice(0,limit)});
    return report.issues.length?1:0;
  }
  if(mode==='repair'&&!v.only)throw Error('repair 需 --only 指定待修位号');
  if(mode!=='repair'&&v.only)throw Error('--only 只用于局部修复');
  let snapshot,frames;
  if(v.snapshot){
    snapshot=read(v.snapshot);
    if(v.parts){
      const d=sheetDisplay(snapshot,read(v.parts),data);
      if(d.issues.length||d.missing.length){print({verdict:'DISPLAY-BLOCKED',...d});return d.issues.length?1:2}
    }
    const actual=fromSnapshot(data,snapshot,frameIssues(snapshot.lines,[],[]).boxes);
    data=actual.measured;frames=actual.frames;
  }
  if(v.reflow&&data.origin?.target)throw Error('已绘页面保留框和 UUID，使用 repair --only');
  if(v.reflow){
    if(data.blocks.some(b=>b.locked||b.parts.some(p=>p.locked)))throw Error('有锁定内容，不能整页重分区');
    for(const b of data.blocks)delete b.box;
  }
  const only=v.only==='auto'?'auto':v.only?.split(/[,，]/).map(s=>s.trim());
  const result=planLayout(data,{lookup:name=>lookup(name,folder),only,intent});
  const verified=checkLayout(result.plan);
  if(intent&&!result.routing)result.routing=preflight(result.plan,intent);
  result.issues=[...verified.issues,...(result.routing?.issues??[])];
  if(result.routing?.missing.length)throw Error('信号试排缺测 '+JSON.stringify(result.routing.missing));
  result.ok=!result.issues.length;
  if(snapshot){
    result.frames=frames;
    result.requiresReadback=true;
    result.warnings.push('离线修复建议，按框差异与 moves 应用后重新采集并核对导线、文字及网表');
  }
  if(mode==='repair')result.sources=input.sources??[];
  if(data.origin?.wires)result.warnings.push('旧页已有导线，移动相关元件后需重新读取引脚并规划受影响连线');
  save(v.out,result);
  if(v.svg)write(v.svg,svgPreview(result.plan,result.routing));
  print({ok:result.ok,framePercent:result.metrics.framePercent,mode:'offline',out:v.out,svg:v.svg,candidates:result.scores.length,cost:result.cost,
    moves:result.moves.length,signalGroups:result.routing?.groups.length,modules:result.metrics.modules,frames:result.frames,requiresReadback:!!result.requiresReadback,
    remaining:result.issues.length,issues:result.issues.slice(0,limit),warnings:result.warnings.slice(0,limit)});
  return result.ok?0:1;
});
