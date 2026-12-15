import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { planLayout, checkLayout, svgPreview } from '../lib/sch-layout.mjs';
import { capture } from '../lib/sch-capture.mjs';
import { frameIssues, auditSheet, textBox, outline } from '../lib/sch-visual.mjs';
import { searchLayouts, lookup, focus, draft } from '../tools/sch-layout.mjs';
import { selectMemory } from '../tools/memory.mjs';

const read=p=>JSON.parse(readFileSync(new URL('../'+p,import.meta.url),'utf8'));
const part=(ref,role='core')=>({ref,role,body:[-12,-8,12,8],angle:0,labels:[{text:ref,box:[-9,10,9,20]}]});
const data=()=>({unit:'10mil',area:[0,0,400,260],blocks:[{name:'通信模块',
  parts:[part('U1'),part('R1','input'),part('R2','output')]}],links:[['R1','U1'],['U1','R2']]});

test('无库时按角色布局，可复现且只读',()=>{
  const d=data(),copy=structuredClone(d),r=planLayout(d);
  assert.deepEqual(d,copy);assert.deepEqual(r,planLayout(d));assert.ok(r.ok);
  const [u,l,m]=r.plan.blocks[0].parts;
  assert.ok(l.at[0]<u.at[0]&&m.at[0]>u.at[0]);
  assert.equal(r.metrics.bends,0);assert.deepEqual(checkLayout(r.plan).issues,[]);
  assert.equal(r.scores.length,3);
});
test('保留锁定件，局部修复严格限制在允许移动的位号',()=>{
  const d=planLayout(data()).plan;
  const [a,b,c]=d.blocks[0].parts;
  a.locked=true;b.at=[a.at[0]-4,a.at[1]];
  assert.equal(checkLayout(d).issues.length,1);
  assert.throws(()=>planLayout(d,{only:['U1']}),/锁定/);
  const original=structuredClone(d);
  const r=planLayout(d,{only:['R1']});
  assert.ok(r.ok);assert.deepEqual(r.moves.map(p=>p.ref),['R1']);
  assert.deepEqual(r.plan.blocks[0].parts[0],a);assert.deepEqual(r.plan.blocks[0].parts[2],c);
  assert.deepEqual(d,original);
  const failed=planLayout(d,{only:['R2']});
  assert.equal(failed.ok,false);assert.deepEqual(failed.plan,d);assert.deepEqual(failed.moves,[]);
});
test('范围、姿态、文字、重复键和超出图幅不能静默通过',()=>{
  for(const change of [d=>d.unit='mil',d=>d.blocks[0].parts[0].angle=45,
    d=>d.blocks[0].parts[0].ref='R1',d=>delete d.blocks[0].parts[0].labels,d=>d.grid=0]){
    const d=data();change(d);assert.throws(()=>planLayout(d));
  }
  const d=data();d.area=[0,0,55,55];assert.equal(planLayout(d).ok,false);
  const r=data();r.blocks[0].parts[0].labels[0].box=[-2,-2,5,5];
  assert.ok(planLayout(r).issues.some(v=>v.code==='文字压本体'));
  r.blocks[0].name='<script> &';
  assert.ok(!svgPreview(planLayout(r).plan).includes('<script>'));
});
test('版式映射使用相对几何，忽略来源绝对坐标，拒绝身份冲突',()=>{
  const d=data(),b=d.blocks[0];b.layout='示例模块';b.parts.forEach(p=>p.from=p.ref);
  const pts=[[0,0],[0,-50],[80,0]].map((pos,i)=>({pos,key:b.parts[i].ref,angle:0}));
  const lookup=()=>({card:{title:'示例模块'},page:{parts:pts}});
  const r=planLayout(d,{lookup});
  for(const p of pts)p.pos=p.pos.map(n=>n-10000);
  assert.deepEqual(r,planLayout(d,{lookup}));
  const [u,l]=r.plan.blocks[0].parts;assert.ok(u.at[1]>l.at[1]);assert.equal(u.at[0],l.at[0]);
  pts[0].identityConflict=true;assert.throws(()=>planLayout(d,{lookup}),/身份冲突/);
  delete b.parts[0].from;b.parts[1].from='missing';assert.throws(()=>planLayout(d,{lookup}),/来源位号/);
});
test('多块布局避开标题栏，固定框不允许互压',()=>{
  const d=data();d.area=[0,0,760,560];d.keepouts=[[540,0,760,140]];
  d.blocks.push({name:'输入模块',parts:[part('J1')]});
  const r=planLayout(d);assert.ok(r.ok);
  assert.equal(r.scores.length,6);
  r.plan.blocks[1].box=r.plan.blocks[0].box;
  assert.ok(checkLayout(r.plan).issues.some(v=>v.code==='分区重叠'));
});
test('有限边框检查首段、后续折点、横边、重合及断边，延长线不算穿框',()=>{
  const box=outline([100,100,400,500]);
  const check=line=>frameIssues([box],[{net:'UART',line}],[]).crossing.length;
  assert.equal(check([380,220,420,220]),1);
  assert.equal(check([160,160,190,160,190,40]),1);
  assert.equal(check([420,600,380,600]),0);
  assert.equal(check([140,100,170,100]),1);
  assert.equal(frameIssues([box.slice(0,-2)],[],[]).openBoxes.length,1);
  assert.equal(frameIssues([box],[],[{x:300,y:104,net:'S'}]).nearLine.length,1);
});
const sheet=()=>({width:1000,height:800,parts:[{...part('U1'),at:[190,170],pins:[{x:172,y:170}]}],
  lines:[outline([100,100,400,500])],rectCount:0,texts:[{text:'测试模块',x:200,y:480}],wires:[],flags:[],missing:[]});
test('旗标中心距离已达标时仍能发现长网名重叠，旋转文字使用实际方向',()=>{
  const d=sheet();
  d.flags=[260,290].map((x,i)=>({id:'f'+i,net:'UART_RX_DEBUG_'+i,x,y:350}));
  const r=auditSheet(d);
  assert.equal(r.closeFlags.length,0);assert.equal(r.textCollide,1);
  assert.deepEqual(r.estimatedNetLabels,d.flags.map(f=>f.net));
  const [x,y,a,b]=textBox({text:'RS485',x:100,y:250,angle:90,align:3});
  assert.ok(a-x<b-y);
});
test('标注与别的导线、符号、框线相交可定位',()=>{
  const d=sheet();
  d.wires=[{id:'w',line:[100,185,220,185,220,170,180,170]}];
  d.texts.push({text:'标题',x:100,y:300});
  const r=auditSheet(d);
  assert.ok(r.textOnWire.some(t=>t[0]==='U1'));assert.ok(r.textOnFrame.includes('标题'));
  assert.deepEqual(r.bodyCross,[[undefined,'U1']]);
});
test('现场采集执行只读 API，核验工程、活动页、本体、标注和矩形框',async()=>{
  const target={projectId:'p',documentId:'d',schematicName:'s',pageName:'a'};
  const group=rows=>({getAll:async()=>rows.map(obj=>Object.fromEntries(Object.entries(obj).map(([k,v])=>['getState_'+k,()=>v])))});
  const eda={dmt_Schematic:{getCurrentSchematicPageInfo:()=>({uuid:'d',titleBlockData:{Width:{value:1000},Height:{value:800}}})},
    sch_PrimitiveComponent:group([{ComponentType:'part',Designator:'U1',X:190,Y:170,Rotation:0,Mirror:false,PrimitiveId:'c',
      Component:{uuid:'unit',libraryUuid:'sample'},Footprint:{uuid:'case'},Supplier:'demo',SupplierId:'code',
      ManufacturerId:'demo-model',OtherProperty:{Value:'10k'},Name:'demo'}]),
    sch_PrimitiveAttribute:group([{ParentPrimitiveId:'c',KeyVisible:false,ValueVisible:true,Key:'Designator',Value:'U1',
      X:180,Y:190,Rotation:0,AlignMode:3,FontSize:10}]),
    sch_SourcePin:{getGeometry:()=>({ok:true,value:[{pinNumber:'1',x:160,y:170,side:'left',
      bodyBBox:{minX:175,minY:160,maxX:205,maxY:180}}]})},
    sch_PrimitiveWire:group([{PrimitiveId:'w',Net:'',Line:[[140,170,160,170],[250,180,260,180]]}]),
    sch_PrimitivePolygon:group([]),sch_PrimitiveText:group([]),
    sch_PrimitiveRectangle:group([{TopLeftX:100,TopLeftY:500,Width:300,Height:400,Rotation:0}])};
  const calls=[],cli={session:{sessionId:'session'},requireDocument:async(k,v)=>{calls.push(v);return target},
    waitConsistent:async()=>{},exec:async(code,time,args)=>new (Object.getPrototypeOf(async()=>{}).constructor)('eda','__CLI__',code)(eda,{args})};
  const s=await capture(cli);
  assert.equal(s.parts[0].selection.supplierId,'code');
  assert.equal(s.parts[0].selection.properties.Value,'10k');
  assert.equal(s.wires.length,2);assert.deepEqual(auditSheet(s).bodyCross,[]);
  assert.equal(s.parts[0].labels.length,1);assert.deepEqual(s.parts[0].body,[-15,-10,15,10]);
  assert.equal(auditSheet(s).boxCount,1);assert.deepEqual(calls,[{},target]);
  assert.deepEqual(draft(s).blocks[0].parts[0].pins,[[-30,0]]);
  eda.sch_SourcePin.getGeometry=()=>({ok:false});await assert.rejects(capture(cli),/引脚几何/);
});
test('原理图经验按阶段独立检索',()=>{
  const rows=read('.dsh/memory/entries.json');
  assert.ok(selectMemory(rows,{stage:'schematic',tags:'穿框'}).some(r=>r.id==='SCH-001'));
});
test('本机库可按完整模块检索、定位并试排演示版式',{skip:!existsSync(new URL('../.dsh/knowledge/local/index.json',import.meta.url))},()=>{
  const db=read('.dsh/knowledge/local/index.json');
  for(const item of db.schematics){
    const r=lookup(item.title);assert.equal(r.card.content,item.content);
    assert.equal(r.page.unit,'10mil');assert.equal(r.page.parts.length,item.stats.parts);
  }
  if(!db.schematics.some(c=>c.chips.includes('TPS54302DDCR')))return;
  const result=searchLayouts('TPS54302');
  assert.ok(result.layouts.some(v=>v.title.includes('降压模块')));
  const item=lookup('DC-DC 降压模块');
  assert.equal(focus(item,'U6').anchor.model,'TPS54302DDCR');
  assert.ok(planLayout(read('examples/sch-layout.json'),{lookup}).ok);
});
