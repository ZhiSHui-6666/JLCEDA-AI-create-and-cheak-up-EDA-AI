import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,writeFileSync,readFileSync,existsSync,rmSync} from 'node:fs';

import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {sample} from '../examples/pcb-assembly.mjs';
import {reviewQuality,padGap,bindEvidence} from '../lib/pcb-quality.mjs';
import {route} from '../tools/pcb-plan.mjs';
import {checkBoard} from '../tools/pcb-gate.mjs';

const root=fileURLToPath(new URL('..',import.meta.url));
const folder=()=>{
  const base=join(root,'_artifacts/demo');
  mkdirSync(base,{recursive:true});
  return mkdtempSync(join(base,'test-progress-'));
};
const read=f=>JSON.parse(readFileSync(join(root,'examples',f+'.json'),'utf8'));
const good=sample(),bad=sample(true),decision=read('pcb-stack');
const codes=q=>q.issues.map(i=>i.code);
const bind=b=>{b.assembly=bindEvidence(b,b.assembly.data);return b};

test('制造图、模型和线孔三项同时复核，正确图可通过，冲突图定位具体器件',()=>{
  const ok=reviewQuality(good),fail=reviewQuality(bad);
  assert.equal(ok.status,'OK',JSON.stringify(ok.missing));
  assert.equal(ok.assembly.modelCount,2);
  assert.equal(fail.status,'BLOCKED');
  assert.deepEqual(fail.missing,[]);
  for(const code of ['BODY_CLASH','SILK_OPENING','SILK_COLLISION','VIA_INSIDE'])assert.ok(codes(fail).includes(code));
  assert.deepEqual(fail.assembly.contacts[0].refs,['T1','T2']);
  assert.equal(fail.viaCounts.paste,1);
  assert.ok(fail.assembly.maskPairs.some(p=>p.ink.ref==='T1'&&p.pad==='T2.1'));
});
test('局部门禁和确认工具采用相同的授权，正式门禁仍显示缺测和丝印问题',async()=>{
  const b=sample(false,{selfSilk:true,misalign:true});
  const s=read('pcb-stack'),q=reviewQuality(b,s,true);
  assert.equal(q.requests.length,1);
  assert.equal(q.status,'INCOMPLETE');
  const dir=folder();
  try{
    const file=join(dir,'board.json'),progress=join(dir,'queue.progress.json'),stack=join(dir,'stack.json');
    writeFileSync(file,JSON.stringify(b));
    const confirm=()=>spawnSync(process.execPath,
      ['tools/pcb-progress.mjs',progress,file,'confirm','demo','OUT','--stack',stack],{cwd:root,encoding:'utf8'});
    writeFileSync(stack,JSON.stringify(s));
    assert.equal(confirm().status,2);
    s.routePermits=[{...q.requests[0],source:'synthetic',userInstruction:'本轮配准缺测可暂记'}];
    writeFileSync(stack,JSON.stringify(s));
    const run=confirm();
    assert.equal(run.status,0,run.stdout+run.stderr);
    assert.equal(JSON.parse(readFileSync(progress,'utf8')).deferred.length,2);
    const partial=await checkBoard(fake(b),{decision:s,partial:true});
    assert.equal(partial.verdict,'PCB-PARTIAL-CHECK-PASS',JSON.stringify(partial.missing));
    const final=await checkBoard(fake(b),{decision:s});
    assert.equal(final.verdict,'FAIL');
    assert.ok(final.missing.some(m=>m.includes('配准')));
  }finally{rmSync(dir,{recursive:true,force:true})}
});
test('禁止位号与同一封装的丝印外框重合',()=>{
  const r=reviewQuality(sample(false,{selfSilk:true}),decision,true);
  assert.deepEqual(codes(r),['SILK_COLLISION']);
  assert.deepEqual(r.assembly.inkPairs,[{first:{kind:'text',ref:'T1'},second:{kind:'outline',ref:'T1'}}]);
});
test('独立钢网开口与孔相交时即使没有邻近焊盘也阻断，钻孔刀径必须一致',()=>{
  const b=sample(false,{pasteHole:true}),r=reviewQuality(b);
  assert.deepEqual(codes(r),['VIA_PASTE']);
  assert.deepEqual(r.missing,[]);
  assert.equal(r.viaCounts.clear,1);
  assert.deepEqual(r.vias.filter(v=>!v.paste).map(v=>v.id),['return']);
  assert.equal(r.vias.find(v=>v.id==='v1').paste,true);
  assert.equal(r.viaCounts.paste,1);
  assert.equal(r.vias[0].paste,true);
  b.Via[0].HoleDiameter=10;
  assert.ok(reviewQuality(bind(b)).missing.some(s=>s.includes('孔径不一致')));
});
test('拒绝旧快照、换页、移动后沿用证据、损坏的导出包与丢失模型',()=>{
  for(const change of [
    b=>delete b.assembly,b=>b.target.documentId='else',b=>b.Component[0].X++,
    b=>b.assembly.data.attr[0].X++,b=>{b.assembly.data.obj='';bind(b)},
    b=>{b.assembly.data.gerber='';bind(b)},b=>{b.Component[1].Y+=100;bind(b)}]){
    const b=structuredClone(good);change(b);
    assert.equal(reviewQuality(b).status,'INCOMPLETE');
  }
});
test('钻孔轮廓切边、铜环碰盘、正常间隙、旋转和椭圆首尾分别处理',()=>{
  const p={X:0,Y:0,Rotation:90,Pad:['RECT',20,50,0]};
  assert.equal(padGap(p,{X:26,Y:0}),1);
  assert.ok(padGap({...p,Pad:['OVAL',20,50]},{X:24,Y:8})>0);
  assert.equal(padGap({...p,Pad:['ELLIPSE',20,20]},{X:0,Y:0}),-10);
  assert.equal(padGap({...p,Pad:['POLYGON',[]]},{X:0,Y:0}),null);
  const b=structuredClone(bad);
  b.Via=[100,120,124,132].map((X,i)=>({...bad.Via[0],X,id:'v'+i}));
  const r=reviewQuality(b);
  assert.deepEqual(r.vias.map(v=>v.hits[0]?.type),['inside','cut','ring',undefined]);
  assert.ok(codes(r).includes('VIA_CUT'));assert.equal(r.viaCounts.ring,1);
  assert.ok(r.missing.length);
});
test('工艺例外绑定当前文档、焊盘、网名与实际孔，无法豁免异网接触',()=>{
  const e={viaId:'v1',padId:'T1p',projectId:'demo',documentId:'demo-page',net:'OUT',
    xMil:100,yMil:100,holeMil:12,diameterMil:24,approved:true,process:'sample',evidence:'sample'};
  const review=(ex,b=bad)=>reviewQuality(b,{quality:{viaExceptions:[ex]}});
  // 2.4 no longer treats a project-supplied boolean as independent approval.
  assert.ok(codes(review(e)).includes('VIA_INSIDE'));
  for(const change of [{net:'IN'},{xMil:200},{diameterMil:25},{documentId:'another'},{approved:false},{process:''},{evidence:''}])
    assert.ok(codes(review({...e,...change})).includes('VIA_INSIDE'));
  const b=structuredClone(bad);b.Pad[0].Net='IN';
  assert.ok(codes(review(e,b)).includes('VIA_PAD_CONFLICT'));
});
test('原封装孔逐孔比对，完整检查须留工艺依据，独立后加的地孔不自动放行',()=>{
  const b=structuredClone(bad);
  b.Via[0].id='T1h';b.Component[0].Pads.push({primitiveId:'h'});
  b.assembly.data.fp.T1+='\n{"type":"VIA","id":"h"}||{"centerX":0,"centerY":0,"holeDiameter":12,"viaDiameter":24}|';
  const r=reviewQuality(bind(b));
  assert.equal(r.viaCounts.native,1);assert.ok(r.missing.some(s=>s.includes('封装孔')));
  assert.deepEqual(reviewQuality(b,{},true).missing,[]);
  b.Via[0].X++;
  assert.ok(codes(reviewQuality(bind(b))).includes('VIA_INSIDE'));
});
test('以项目证据约束局部朝向、间距、关键脚、网络长度和过孔数量',()=>{
  const q={minGapMm:2,gapEvidence:'sample',modules:[{name:'signal',refs:['T1','T2'],maxSizeMm:[2,3],
    evidence:'sample',rotations:{T1:[90]},links:[{from:'T1.1',to:'T2.1',maxMm:2}]}],
    nets:{OUT:{maxVias:0,maxLengthMm:2,evidence:'sample'}}};
  const r=reviewQuality(good,{quality:q});
  for(const code of ['MODULE_SPAN','MODULE_ROTATION','PIN_SPAN','BODY_GAP','LENGTH_BUDGET'])
    assert.ok(codes(r).includes(code),code);
  assert.equal(r.modules[0].links[0].gapMm,3.048);
  assert.ok(codes(reviewQuality(bad,{quality:q})).includes('VIA_BUDGET'));
  assert.equal(reviewQuality(good,{quality:{nets:{ABSENT:{maxVias:1}}}}).status,'INCOMPLETE');
});
test('无脚距依据时允许明确只测量，漏填、拼错或同时指定上限均不放行',()=>{
  const run=link=>reviewQuality(good,{quality:{modules:[{name:'demo',refs:['T1','T2'],evidence:'demo',
    links:[{from:'T1.1',to:'T2.1',...link}]}]}});
  const r=run({measureOnly:true});
  assert.equal(r.status,'OK');
  assert.ok(r.warnings.some(w=>w.code==='REVIEW_PIN_SPAN'));
  assert.equal(r.modules[0].links[0].gapMm,3.048);
  for(const link of [{},{maxMM:2},{measureOnly:true,maxMm:1}])assert.equal(run(link).status,'INCOMPLETE');
});
test('局部寻路对同网起终点也避孔，保留同层连接机会',()=>{
  const p=read('pcb-route');
  const preview=route(p);
  assert.equal(preview.status,'PREVIEW');
  assert.equal(route({...p,viaKeepouts:[]}).status,'BLOCKED');
  assert.equal(route({...p,viaKeepouts:[p.bounds]}).status,'BLOCKED');
  assert.equal(route({...p,viaKeepouts:[p.bounds],obstacles:[]}).vias.length,0);
});

function fake(b){
  const api=b.assembly.data;
  const eda={pcb_Layer:{getTheNumberOfCopperLayers:()=>2,getAllLayers:()=>b.layerList,getStackup:()=>b.stack},
    pcb_Drc:{getCurrentRuleConfiguration:()=>b.rules,checkDetailed:()=>b.drc},
    pcb_Document:{getRatlines:()=>b.rats},lib_Footprint:{getDocumentSource:k=>api.fp[k]},
    pcb_ManufactureData:{getGerberFile:()=>archive(api.gerber),get3DFile:()=>archive(api.obj)}};
  const archive=content=>({content,size:Buffer.byteLength(content,'base64')});
  class Reader{readAsDataURL(f){this.result='data:application/zip;base64,'+f.content;this.onload()}}
  for(const k of ['Line','Arc','Pad','Via','Component','Polyline','Pour','Poured','Fill','Attribute']){
    eda['pcb_Primitive'+k]={getAll:()=> (k==='Attribute'?api.attr:b[k]).map(row=>new Proxy({},{
      get:(_,field)=>()=>field==='getState_PrimitiveId'?row.id:row[field.slice(9)]}))};
  }
  return {server:b.server,session:{sessionId:'demo'},requireDocument:async()=>b.target,
    exec:(code,time,args)=>Function('eda','EPCB_LayerId','__CLI__','FileReader',
        'return (async()=>{'+code+'})()')(eda,{MULTI:12},{args},Reader)};
}
test('整板与局部门禁真的读取制造图和模型，零 DRC 和零飞线不能放行干涉',async()=>{
  const g=await checkBoard(fake(good),{decision});
  assert.equal(g.verdict,'PCB-AUTO-PASS',JSON.stringify(g.missing));
  for(const partial of [true,false]){
    const r=await checkBoard(fake(bad),{decision,partial});
    assert.equal(r.verdict,'FAIL');assert.ok(codes(r.quality).includes('BODY_CLASH'));
    assert.ok(codes(r.quality).includes('VIA_INSIDE'));
  }
});
test('布局确认锁定项目预算，替换、删除决策会阻断，键顺序和缩进不影响进度',()=>{
  const dir=folder();
  try{
    const file=join(dir,'board.json'),progress=join(dir,'queue.progress.json'),stack=join(dir,'stack.json');
    const run=(action,doc)=>spawnSync(process.execPath,
      ['tools/pcb-progress.mjs',progress,file,action,'demo','OUT','--stack',doc],{cwd:root,encoding:'utf8'});
    const q=read('pcb-quality-stack');
    writeFileSync(file,JSON.stringify(good));
    const confirmed=run('confirm','examples/pcb-quality-stack.json');
    assert.equal(confirmed.status,0,confirmed.stderr+confirmed.stdout);
    const state=readFileSync(progress,'utf8');
    assert.equal(run('done','examples/pcb-stack.json').status,1);
    writeFileSync(stack,JSON.stringify({...q,quality:{...q.quality,nets:{}}}));
    assert.equal(run('done',stack).status,1);
    assert.equal(readFileSync(progress,'utf8'),state);
    const legacy=JSON.parse(state);delete legacy.decisionDigest;
    writeFileSync(progress,JSON.stringify(legacy));
    assert.equal(run('done','examples/pcb-quality-stack.json').status,1);
    writeFileSync(progress,state);
    writeFileSync(stack,JSON.stringify(Object.fromEntries(Object.entries(q).reverse()),null,4));
    const done=run('done',stack);
    assert.equal(done.status,0,done.stderr+done.stdout);
    assert.equal(JSON.parse(done.stdout).stage,'pour-review');
  }finally{rmSync(dir,{recursive:true,force:true})}
});
test('命令行失败和缺测退出码独立，冲突快照不能确认进度',()=>{
  const dir=folder();
  try{
    const run=(...args)=>spawnSync(process.execPath,args,{cwd:root,encoding:'utf8'});
    const file=join(dir,'board.json'),progress=join(dir,'queue.progress.json');
    for(const [b,n] of [[good,0],[{...good,assembly:null},2],[bad,1]]){
      writeFileSync(file,JSON.stringify(b));
      const p=run('tools/pcb-quality.mjs',file,'--stack','examples/pcb-stack.json');
      assert.equal(p.status,n,p.stderr);
    }
    const p=run('tools/pcb-progress.mjs',progress,file,'confirm','demo','OUT','--stack','examples/pcb-stack.json');
    assert.equal(p.status,1);assert.equal(existsSync(progress),false);
  }finally{rmSync(dir,{recursive:true,force:true})}
});
