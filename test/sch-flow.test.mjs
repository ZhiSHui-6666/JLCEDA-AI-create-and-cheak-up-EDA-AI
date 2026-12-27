import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {planLayout,svgPreview,checkLayout,preflight} from '../lib/sch-layout.mjs';
import {auditSheet,outline} from '../lib/sch-visual.mjs';
import {isRail,auditFlow} from '../lib/sch-flow.mjs';
import {localTree} from '../lib/sch-local-router.mjs';
import {checkSelection} from '../lib/sch-selection.mjs';
import {classifySch} from '../tools/drc-severity.mjs';
import {main as route} from '../tools/route-nets.mjs';
import {checkSchematic} from '../tools/sch-gate.mjs';
import {lookup} from '../tools/sch-layout.mjs';

const example=name=>fileURLToPath(new URL('../examples/'+name+'.json',import.meta.url));
const get=name=>JSON.parse(readFileSync(example(name),'utf8'));
const data=get('sch-signal'),intent=get('sch-signal-intent');
const result=planLayout(data,{intent}),plan=result.plan;
const target={projectId:'demo',documentId:'page',schematicName:'module',pageName:'test'};
const demoSelection={libraryUuid:'library',uuid:'model',footprintUuid:'footprint',manufacturerId:'demo',supplierId:'sample',properties:{Value:'10k'}};

test('主链按信号引脚对齐，支路按锚点放置并生成可复查的试排线',()=>{
  assert.ok(result.ok,JSON.stringify(result.issues));
  const [j,u,r,out,c,fb]=plan.blocks[0].parts;
  assert.equal(j.at[1]+10,u.at[1]);
  assert.ok(u.at[0]<r.at[0]&&r.at[0]<out.at[0]);
  assert.ok(c.at[1]<r.at[1]&&fb.at[1]<u.at[1]);
  assert.equal(result.routing.groups.length,4);
  assert.ok(result.routing.groups.every(g=>g.mode==='local'&&!g.flag));
  assert.match(svgPreview(plan,result.routing),/FILTER_OUT/);
  assert.ok(result.metrics.modules[0].coverage>0);
  const q=structuredClone(plan);
  q.blocks[0].parts[4].at[1]+=150;
  assert.ok(checkLayout(q).issues.some(e=>e.code.includes('方向')));
  const repaired=planLayout(q,{only:['C1'],intent});
  assert.ok(repaired.ok);
  assert.deepEqual(repaired.moves.map(p=>p.ref),['C1']);
  assert.deepEqual(planLayout(plan,{only:['C1'],intent}).moves,[]);
  const invalid=structuredClone(data);
  invalid.blocks[0].parts[1].pinNumbers.pop();
  assert.throws(()=>planLayout(invalid,{intent}),/pinNumbers/);
  const missing=structuredClone(intent);delete missing['U1.1'];
  assert.throws(()=>planLayout(data,{intent:missing}),/U1.1/);
});
test('反馈拼错形成两个短桩时保留单脚警告并拦截关键支路',()=>{
  const wrong={...intent,'R2.1':'F8'};
  const r=planLayout(data,{intent:wrong});
  assert.equal(r.ok,false);
  assert.ok(r.issues.some(i=>i.net==='FB'&&i.code.includes('关键支路')));
  assert.deepEqual(new Set(r.warnings.map(w=>w.net)),new Set(['FB','F8']));
  const ports=structuredClone(data);
  delete ports.blocks[0].requiredNets;
  const preview=planLayout(ports,{intent:wrong});
  assert.ok(preview.ok);
  assert.equal(preview.warnings.length,2);
});
test('成品版式有映射时保留相似度，无映射不打分',()=>{
  const r=planLayout(get('sch-quickstart'),{lookup:n=>lookup(n,new URL('../.dsh/knowledge/demo/',import.meta.url))});
  assert.ok(r.metrics.modules[0].similarity>80);
  assert.equal(r.metrics.modules[1].similarity,null);
});
test('多脚信号共用单个树形线组，分支插入显式顶点，不穿过障碍',()=>{
  const pins=[[10,40],[100,40],[60,10]].map(([x,y],i)=>({x,y,des:'P',n:i}));
  const g=localTree('SW',pins,{blocked:()=>false});
  assert.equal(g.segs.length,3);
  assert.equal(g.pts.filter(([x,y])=>x===60&&y===40).length,3);
  const bypass=localTree('FB',pins.slice(0,2),{blocked:([x,y,u,v])=>y===40&&v===40&&Math.min(x,u)<50&&Math.max(x,u)>50});
  assert.equal(bypass.segs.length,3);
  assert.equal(localTree('FB',pins,{blocked:()=>true}),null);
});
const pin=(ref,x,y=100)=>({ref,pins:[{x,y,n:'1'}]});
const trio=[pin('U1',10),pin('L1',90),pin('D1',50,60)];
const sw={'U1.1':'BUCK_SW','L1.1':'BUCK_SW','D1.1':'BUCK_SW'};
const block={name:'降压模块',parts:trio,mainPath:['U1','L1']};
const flow=(wires,flags=[],blocks=[block])=>auditFlow({parts:trio,wires,flags},{blocks},sw);
test('同名短桩即使网表名正确也阻断，隐藏网名不能伪造物理连通',()=>{
  const wires=trio.map(({pins:[q]},i)=>({id:String(i),line:[q.x,q.y,q.x,q.y+10]}));
  const flags=wires.map(w=>({x:w.line[2],y:w.line[3],net:'BUCK_SW'}));
  const bad=flow(wires,flags);
  assert.ok(bad.issues.some(i=>i.code.includes('孤岛')));
  assert.ok(bad.issues.some(i=>i.code.includes('重复网标')));
  assert.equal(bad.blocks[0].connected,0);
  const hidden=wires.map(w=>({...w,net:'BUCK_SW',hidden:true,id:'same'}));
  assert.ok(flow(hidden).issues.some(i=>i.code.includes('孤岛')));
});
test('穿过线段、独立线端点相触均不认作实体分支，跨区允许一次桥接',()=>{
  const wire={id:'w',net:'BUCK_SW',line:[10,100,90,100]};
  const branch={id:'w',hidden:true,line:[50,100,50,60]};
  assert.ok(flow([wire,branch]).issues.length);
  wire.line=[10,100,50,100,90,100];
  assert.ok(flow([wire,{...branch,id:'other'}]).issues.length);
  assert.deepEqual(flow([wire,branch]).issues,[]);
  assert.ok(flow([wire,branch],[{x:90,y:100,net:'BUCK_SW'}]).issues.some(v=>v.code.includes('重复')));
  const r=flow([wire,{id:'other',net:'BUCK_SW',line:[50,60,70,60]}],[],
    [{...block,parts:trio.slice(0,2)},{name:'输出模块',parts:trio.slice(2)}]);
  assert.deepEqual(r.issues,[]);assert.deepEqual(r.blocks.map(b=>b.bridges),[1,1]);
});
test('仅精确供电名豁免，主电源路径可以指定为需实体连线',()=>{
  for(const n of ['BUCK_VIN','F_OUT','BIAS_1V65','VREF','GND_SENSE','COMP','SW','FB'])assert.equal(isRail(n),false);
  for(const n of ['3V3','GND','+5V','VIN','AVDD'])assert.equal(isRail(n),true);
  assert.equal(isRail('VIN',{signalNets:['VIN']}),false);
  const unplanned=structuredClone(plan);delete unplanned.blocks[0].mainPath;
  assert.ok(preflight(unplanned,intent).missing.length);
});
test('改值沿用旧供应商编号、封装漂移、缺失样本和无采购编号分别报告',()=>{
  const actual=[{ref:'R1',selection:structuredClone(demoSelection)}],records={R1:demoSelection};
  assert.deepEqual(checkSelection(actual,records).issues,[]);
  actual[0].selection.properties.Value='100k';actual[0].selection.footprintUuid='other';
  assert.deepEqual(checkSelection(actual,records).issues.map(i=>i.field),['footprintUuid','properties.Value']);
  assert.ok(checkSelection(actual,{...records,C1:demoSelection}).missing.length);
  assert.deepEqual(checkSelection(actual,{...records,C1:demoSelection},{partial:true}).missing,[]);
  assert.ok(checkSelection([{ref:'R1'}],records).missing.length);
  const custom={...demoSelection,supplierId:null,reason:'自制测试件'};
  assert.equal(checkSelection([{ref:'R1',selection:custom}],{R1:custom}).unbound.length,1);
  assert.equal(classifySch('ATTRMATCHCODE'),'error');
});

test('只有公差或通用名称不算冻结阻值，10k 改成 100k 须报告位号',()=>{
  const part={ref:'R1',selection:{...demoSelection,name:'Resistor',properties:{Tolerance:'1%',Value:'100k'}}};
  for(const record of [{properties:{Tolerance:'1%'}},{name:'Resistor',properties:{}},{name:'10kΩ',properties:{}}]){
    const report=checkSelection([part],{R1:{...demoSelection,...record}});
    assert.ok(report.missing.some(m=>m.ref==='R1'));
  }
  const conflict=checkSelection([part],{R1:demoSelection});
  assert.deepEqual(conflict.issues,[{ref:'R1',field:'properties.Value',expected:'10k',actual:'100k'}]);
  for(const [ref,name] of [['C1','10μF'],['L2','22uH'],['R1','4K7']]){
    const row={...demoSelection,name,properties:{}};
    assert.deepEqual(checkSelection([{ref,selection:row}],{[ref]:row}).missing,[]);
  }
  const custom={...demoSelection,properties:{nominal:'4.7uF'},valueKey:'nominal'};
  assert.deepEqual(checkSelection([{ref:'C2',selection:custom}],{C2:custom}).missing,[]);
});

function mock(){
  const b=plan.blocks[0],calls=[],wires=[],flags=[];
  const parts=b.parts.map(p=>{
    const [x,y]=p.at;
    return {des:p.ref,bb:{x1:x+p.body[0],y1:y+p.body[1],x2:x+p.body[2],y2:y+p.body[3]},
      pins:p.pins.map(([a,c],i)=>({x:x+a,y:y+c,n:p.pinNumbers[i],
        s:a<p.body[0]?'left':a>p.body[2]?'right':c>p.body[3]?'top':'bottom'}))};
  });
  const geo={parts,width:840,height:520,rects:[[35,485,770,365,0]],polys:[],flags,wires};
  const cli={requireDocument:async()=>target,waitConsistent:async()=>{},waitPersist:async()=>true,
    exec:async(code,t,args)=>{
      if(code.includes('sch_SourcePin.getGeometry'))return structuredClone(geo);
      if(code.includes('sch_ManufactureData'))return intent;
      if(code.includes('Document.save')){calls.push('saved');return true}
      if(code.includes('.add(')||code.includes('.addNetFlag(')){
        const id='id'+calls.length;calls.push(args);
        (args.line?wires:flags).push({id,...args});
        return {ok:true,value:{primitiveId:id}};
      }
      return structuredClone({wires,flags});
    }};
  return {cli,calls,geo};
}
const options={layout:plan,intentPath:example('sch-signal-intent'),dryRun:false};
test('有信号时拒绝逐脚模式，布线受阻不写也不清场',async()=>{
  const {cli,calls,geo}=mock();
  await assert.rejects(route({...options,cli,topology:'perpin',wipe:true}),/per-pin/);
  geo.annotations=[{x:300,y:290,text:'遮挡'}];
  assert.equal((await route({...options,cli,wipe:true})).mode,'plan-rejected');
  assert.deepEqual(calls,[]);
});
test('整页实线写入模拟，主链四个单独带名组无多余旗标，电源仍可用旗标',async()=>{
  const {cli,geo}=mock();
  const r=await route({...options,cli});
  assert.ok(r.ok,JSON.stringify(r));
  assert.equal(geo.wires.filter(w=>w.net).length,4);
  assert.ok(geo.flags.length&&geo.flags.every(f=>isRail(f.net)));
  assert.equal(r.flow.blocks[0].connected,4);
});
test('单组返修先核锁定，模拟原位修改后保持其余对象',async()=>{
  const {cli,geo}=mock();
  assert.ok((await route({...options,cli})).ok);
  const old=geo.wires.find(w=>w.net),replaceId=old.id,exec=cli.exec;
  const frozen=structuredClone(geo.wires.filter(w=>w!==old));
  old.locked=true;
  assert.equal((await route({...options,cli,replaceId})).ok,false);
  old.locked=false;
  let modified=0;
  cli.exec=async(code,t,args)=>{
    if(code.includes('sch_PrimitiveWire.modify')){
      assert.equal(args.id,old.id);old.line=args.line;modified++;return args.id;
    }
    return exec(code,t,args);
  };
  const r=await route({...options,cli,replaceId});
  assert.ok(r.ok,JSON.stringify(r));assert.equal(modified,1);
  assert.deepEqual(geo.wires.filter(w=>w!==old),frozen);
});
function sample(){
  const part={ref:'U1',id:'unit',at:[150,150],angle:0,pins:[[-20,0]],labels:[],body:[-10,-10,10,10]};
  const b={name:'信号模块',box:[40,40,330,310],parts:[part]};
  const d={unit:'10mil',area:[0,0,500,400],keepouts:[[360,0,500,80]],blocks:[b]};
  const s={parts:[{...part,selection:demoSelection,pins:[{n:'1',x:130,y:150,side:'left'}]}],
    target,lines:[outline(b.box)],texts:[{text:b.name,x:130,y:287}],flags:[],width:500,height:400,missing:[],rects:[],
    wires:[{id:'wire',line:[130,150,100,150],net:'OUT',hidden:true}]};
  return {s,d};
}
test('图幅外孤立版本号、导线、旗标和框线也检查完整范围',()=>{
  const {s,d}=sample();
  s.texts.push({text:'V1.0',x:30,y:2});s.flags.push({net:'GND',x:505,y:10});
  s.wires.push({id:'o',line:[-1,8,4,8]});s.lines.push([50,330,50,410]);
  const r=auditSheet(s,d);
  assert.deepEqual(new Set(r.outside.map(i=>i.kind)),new Set(['标注','旗标','导线','框线']));
});
test('自动门禁核对真实选型、网表和 DRC 分组，警告保留原级别并阻断交付',async()=>{
  const {s,d}=sample(),groups=[],nets={'U1.1':'OUT'};
  const cli={session:{sessionId:'session'},requireDocument:async()=>target,waitConsistent:async()=>{},
    exec:async code=>{
      if(code.includes('getAllSchematicPagesInfo'))return {page:{id:target.documentId,visible:true,
        fields:Object.fromEntries(['Company','Drawed','Reviewed','Part Number','Version','Page Size'].map(k=>[k,{value:'demo'}]))},
        pages:[{id:target.documentId,name:'模块'}]};
      if(code.includes('sch_Drc'))return {groups};
      if(code.includes('getSvgFile'))return '<svg viewBox="0 -400 500 400"><rect id="table-demo-a-fill-rect" x="360" y="-80" width="70" height="80"/><rect id="table-demo-b-fill-rect" x="430" y="-80" width="70" height="80"/><polyline points="100 -150 130 -150" data-group-id="wire" c_partid="wire"/></svg>';
      if(code.includes('sch_ManufactureData'))return nets;
      if(code.includes('sch_SourcePin')){
        const r=structuredClone(s);r.parts[0].pins[0].body={minX:140,minY:140,maxX:160,maxY:160};return r;
      }
      return {parts:1,pins:1,floating:[]};
    }};
  const gate=()=>checkSchematic(cli,nets,1,d,{U1:demoSelection});
  const hidden=await gate();
  assert.equal(hidden.verdict,'FAIL');assert.equal(hidden.display.issues.length,2);
  s.parts[0].labels=['U1','demo'].map((text,i)=>({text,x:155,y:185+i*22,size:10,align:5,angle:0}));
  const good=await gate();assert.equal(good.verdict,'SCHEMATIC-AUTO-PASS',JSON.stringify(good.blockers));
  assert.equal(good.layout.svg.ok,true);
  const read=cli.exec;
  cli.exec=async code=>code.includes('getSvgFile')?'<svg/>':read(code);
  assert.equal((await gate()).verdict,'INCOMPLETE');
  cli.exec=read;
  groups.push({rule:'ATTRMATCHCODE',type:'warn',affected:[{ref:'C1'},{ref:'R1'}]},
    {rule:'ATTRMATCHCODE',type:'warn',affected:[{ref:'C18'},{ref:'C19'}]});
  const bad=await gate();
  assert.equal(bad.verdict,'FAIL');assert.equal(bad.drc.groups[0].type,'warn');
  assert.ok(bad.blockers.some(b=>b.includes('2 组')&&b.includes('C19')&&b.includes('R1')));
});

test('多页同图册按当前页布线，核完整网表前后保持异页引脚',async()=>{
  const multi={...options,layout:{...plan,origin:{target}}};
  const {cli,geo}=mock();geo.pageIds=['other',target.documentId].sort();
  const original=cli.exec;
  cli.exec=async(code,t,args)=>{
    if(code.includes('sch_ManufactureData'))return {...intent,'C200.1':'VBUS'};
    if(code.includes('getAllSchematicPagesInfo')&&!code.includes('sch_SourcePin'))return geo.pageIds;
    return original(code,t,args);
  };
  const r=await route({...multi,cli});
  assert.equal(r.ok,true,JSON.stringify(r));
  assert(r.netlist.projectCheckPending&&r.netlist.scope==='page');
});
test('多页布局身份缺失不执行写入，其他页网络变化不得保存',async()=>{
  const {cli,geo,calls}=mock();geo.pageIds=['other',target.documentId].sort();
  await assert.rejects(route({...options,cli}),/origin.target/);
  assert.equal(calls.length,0);
  const original=cli.exec;let n=0;
  cli.exec=async(code,t,args)=>{
    if(code.includes('sch_ManufactureData'))return {...intent,'C200.1':n++?'OTHER':'VBUS'};
    if(code.includes('getAllSchematicPagesInfo')&&!code.includes('sch_SourcePin'))return geo.pageIds;
    return original(code,t,args);
  };
  const r=await route({...options,layout:{...plan,origin:{target}},cli});
  assert.equal(r.ok,false);
  assert(r.netlist.mismatch.some(x=>x.otherPageChanged));
  assert(!calls.includes('saved'));
});
test('整图意图只合并独立脚号，未登记网络保留为失败',async()=>{
  const {mergeIntents,compareNetlist}=await import('../tools/sch-net-verify.mjs');
  assert.throws(()=>mergeIntents([intent,intent]),/跨页引脚重复/);
  assert.equal(compareNetlist(mergeIntents([intent,{'J700.1':'DATA'}]),{...intent,'J700.1':'DATA'}).ok,true);
  assert.equal(compareNetlist(intent,{...intent,'J700.1':'DATA'}).ok,false);
});
