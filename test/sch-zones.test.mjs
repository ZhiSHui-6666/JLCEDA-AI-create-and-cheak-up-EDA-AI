import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { auditSheet, outline } from '../lib/sch-visual.mjs';
import { expectedLayout, checkLayout, planLayout, fromSnapshot } from '../lib/sch-layout.mjs';
import { checkSchematic } from '../tools/sch-gate.mjs';
import { lookup } from '../tools/sch-layout.mjs';

const base=()=>expectedLayout({
  area:[0,0,1000,800],unit:'10mil',keepouts:[[700,0,1000,200]],
  blocks:[{name:'电源模块',box:[30,220,490,770],parts:[p('U1',140)]},
          {name:'接口模块',box:[510,220,970,770],parts:[p('J1',620)]}]
});
function p(ref,x){
  return {ref,at:[x,400],angle:0,body:[-10,-10,10,10],pins:[[-20,0],[20,0]],labels:[{text:ref,box:[-10,20,12,32]}]};
}
const target={projectId:'demo',documentId:'demo-page',kind:'schematic'};
function live(d){
  const parts=d.blocks.flatMap(b=>b.parts).map(p=>({...structuredClone(p),id:'id-'+p.ref,
    pins:p.pins.map(([a,b])=>({x:a+p.at[0],y:b+p.at[1]}))}));
  return {unit:'10mil',width:1000,height:800,parts,lines:d.blocks.map(b=>outline(b.box)),
    texts:d.blocks.map(b=>({text:b.name,x:b.box[0]+80,y:b.box[3]-22})),target,
    flags:[],wires:[],missing:[],rects:[],captured:'sample',sessionId:'demo-session'};
}

test('图幅、框间与标题栏间距等于阈值可通过，少一个单位就拒绝',()=>{
  const d=base();
  assert.deepEqual(auditSheet(live(d),d).zoneIssues,[]);
  for(const change of [
    q=>q[0].box[0]=29,q=>q[0].box[0]=0,q=>q[0].box[0]=-1,q=>q[0].box[3]=771,
    q=>q[1].box[2]=971,q=>q[0].box[1]=29,q=>q[1].box[1]=219,
    q=>q[1].box[0]=509,q=>q[1].box[0]=490,q=>q[1].box[0]=489]){
    const m=base();change(m.blocks);
    assert.ok(checkLayout(m).issues.length);
    assert.ok(auditSheet(live(m),d).zoneIssues.length);
    assert.ok(auditSheet(live(m)).zoneIssues.length);
  }
  assert.throws(()=>checkLayout({...d,clearance:{frame:0}}));
  assert.throws(()=>checkLayout({...d,clearance:{typo:8}}));
});

test('本体、引脚与整段跑到框外的标注均按本区核对，标题区单独保留',()=>{
  for(const [kind,change] of [
    ['本体',q=>q.body[0]=-110],['引脚',q=>q.pins[0][0]=-150],
    ['引脚',q=>q.pins[0][0]=-91],['标注',q=>q.labels[0].box=[-150,20,-125,32]],
    ['标注',q=>q.labels[0].box=[-96,20,-70,32]],['本体',q=>q.at[1]=735]]){
    const m=base();change(m.blocks[0].parts[0]);
    assert.ok(checkLayout(m).issues.some(v=>v.code.includes(kind)),kind);
    assert.ok(auditSheet(live(m),base()).zoneIssues.some(v=>v.code.includes(kind)),kind);
  }
  const d=base(),u=d.blocks[0].parts[0];
  u.pins[0][0]=-90;u.labels[0].box=[-95,20,-75,32];
  assert.deepEqual(checkLayout(d).issues,[]);
  assert.deepEqual(auditSheet(live(d),d).zoneIssues,[]);
});

test('布线、网名与功能标题分别检查，不能仅凭全页有标题通过',()=>{
  const d=base(),s=live(d);
  s.wires.push({id:'w',net:'',line:[40,300,140,300]});
  assert.deepEqual(auditSheet(s,d).zoneIssues,[]);
  s.wires[0].line[0]=39;
  s.flags.push({id:'f',net:'UART_TX_LONG',x:66,y:320});
  s.texts.pop();
  const codes=auditSheet(s,d).zoneIssues.map(v=>v.code);
  for(const kind of ['分区标题','网名','导线'])assert.ok(codes.some(x=>x.includes(kind)),kind);
});

test('元件对调、错页、身份冲突与缺少归属基准分开报告',()=>{
  const d=base(),s=live(d);
  assert.ok(auditSheet(s).missing.length);
  [s.parts[0].at,s.parts[1].at]=[s.parts[1].at,s.parts[0].at];
  const r=auditSheet(s,d);
  assert.equal(r.zoneIssues.filter(v=>v.code==='器件未落在指定分区').length,2);
  d.origin={target:{...target,documentId:'other'}};
  assert.throws(()=>auditSheet(s,d),/身份/);
  delete d.origin;
  s.parts[0].ref='J1';
  assert.throws(()=>fromSnapshot(d,s,[]),/身份/);
});

test('首尾闭合还需四条完整框边，单边内分段允许通过',()=>{
  const d=base(),s=live(d);
  s.lines[0]=[30,220,490,220,490,770,30,220];
  assert.equal(auditSheet(s,d).openBoxes.length,1);
  s.lines[0]=[30,220,250,220,490,220,490,770,30,770,30,220];
  assert.deepEqual(auditSheet(s,d).openBoxes,[]);
  assert.deepEqual(auditSheet(s,d).zoneIssues,[]);
});

test('按回读重算越框器件，只动问题位号并恢复目标框，锁定项不移',()=>{
  const d=base(),m=structuredClone(d);
  m.blocks[0].parts[0].at=[42,340];m.blocks[0].box[0]=0;
  const current=live(m);
  const {measured,frames}=fromSnapshot(d,current,m.blocks.map(b=>b.box));
  assert.equal(frames.restore[0].name,'电源模块');assert.equal(frames.unexpected.length,1);
  const result=planLayout(measured,{only:'auto'});
  assert.ok(result.ok);assert.deepEqual(result.moves.map(m=>m.ref),['U1']);
  assert.deepEqual(auditSheet(live(result.plan),d).zoneIssues,[]);
  measured.blocks[0].parts[0].locked=true;
  const locked=planLayout(measured,{only:'auto'});
  assert.equal(locked.ok,false);assert.deepEqual(locked.moves,[]);
});

test('现场门禁执行方案比对，未附方案返回缺测',async()=>{
  const d=base(),s=live(d);
  const cli={session:{sessionId:'trial'},requireDocument:async()=>target,waitConsistent:async()=>{},
    exec:async code=>{
      if(code.includes('getAllSchematicPagesInfo'))return {page:{id:target.documentId,visible:true,
        fields:Object.fromEntries(['Company','Drawed','Reviewed','Part Number','Version','Page Size'].map(k=>[k,{value:'demo'}]))},
        pages:[{id:target.documentId,name:'试验'}]};
      if(code.includes('sch_Drc'))return {groups:[]};
      if(code.includes('sch_SourcePin'))return {...structuredClone(s),parts:s.parts.map(p=>({...p,labels:[{text:p.ref,x:p.at[0],y:430,size:10,align:5,angle:0}],
        pins:p.pins.map(q=>({...q,body:{minX:p.at[0]-10,minY:390,maxX:p.at[0]+10,maxY:410}}))}))};
      return {parts:2,pins:4,floating:[]};
    }};
  const incomplete=await checkSchematic(cli,undefined,1,d);
  assert.equal(incomplete.verdict,'INCOMPLETE');
  assert.ok(incomplete.missing.some(s=>String(s).includes('--intent')));
  assert.ok(incomplete.missing.some(s=>String(s).includes('--parts')));
  assert.equal((await checkSchematic(cli,undefined,1)).verdict,'INCOMPLETE');
  s.parts[0].pins[0].x=20;
  const result=await checkSchematic(cli,undefined,1,d);
  assert.equal(result.verdict,'FAIL');assert.ok(result.blockers.some(b=>b.startsWith('G13')));
});

test('公开演示在无本机案例时也能试排，命令行核验、修复与复检可独立执行',()=>{
  const file=fileURLToPath(new URL('../tools/sch-layout.mjs',import.meta.url));
  const sample=fileURLToPath(new URL('../examples/sch-quickstart.json',import.meta.url));
  const base=fileURLToPath(new URL('../_artifacts/demo/',import.meta.url));
  mkdirSync(base,{recursive:true});
  const folder=mkdtempSync(join(base,'eda-public-test-'));
  const name=k=>join(folder,k+'.json');
  const run=(status,...args)=>{
    const p=spawnSync(process.execPath,[file,...args],{encoding:'utf8',cwd:folder});
    assert.equal(p.status,status,p.stderr+p.stdout);return JSON.parse(p.stdout);
  };
  try{
    assert.ok(run(0,'plan',sample,'--demo','--out',name('plan')).ok);
    const plan=JSON.parse(readFileSync(name('plan'),'utf8')).plan;
    const readback=live(plan);readback.height=720;
    readback.parts.find(p=>p.ref==='R1').selection={properties:{Value:'10kΩ'}};
    writeFileSync(name('good'),JSON.stringify(readback));
    assert.equal(run(0,'check',name('good'),'--layout',name('plan')).verdict,'GEOMETRY-PASS');
    run(2,'check',name('good'));
    readback.parts[0].at[0]=20;
    writeFileSync(name('bad'),JSON.stringify(readback));
    run(1,'check',name('bad'),'--layout',name('plan'));
    const repair=run(0,'repair',name('plan'),'--snapshot',name('bad'),'--only','auto','--out',name('fix'));
    assert.equal(repair.requiresReadback,true);
    assert.equal(repair.moves,1);
    run(0,'check',name('fix'));
    const demo=lookup('信号指示模块',new URL('../.dsh/knowledge/demo/',import.meta.url));
    assert.equal(demo.card.evidence,'synthetic');
  }finally{rmSync(folder,{recursive:true,force:true})}
});
