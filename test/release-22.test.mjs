import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {connect} from '../lib/eda.mjs';
import {checkRoutingCall} from '../lib/mcp-http.mjs';
import {inspectLayers,readLayerFacts,ruleLayerCount} from '../lib/pcb-layers.mjs';
import {decideStack} from '../lib/pcb-stack.mjs';
import {checkBoard} from '../tools/pcb-gate.mjs';
import {advance} from '../tools/pcb-progress.mjs';
import {canvasWires,checkSvg,checkWireDrawing,uniqueBranches} from '../lib/sch-wire-check.mjs';

const demo=n=>JSON.parse(readFileSync(new URL('../examples/'+n+'.json',import.meta.url)));
const decision=demo('pcb-stack'),conflict=demo('pcb-layer-conflict');
const clean=()=>{
  const b=structuredClone(conflict);
  b.copperCount=2;b.layerList=b.layerList.filter(l=>l.id<=2);
  b.Line=[];b.Pad=[{id:'p',Net:'GND',Layer:12,X:1,Y:1,Rotation:0,Pad:['RECT',10,10]}];
  b.Pour=[1,2].map(Layer=>({id:'p'+Layer,Net:'GND',Layer}));
  b.Poured=b.Pour.map(p=>({Layer:p.Layer,PourPrimitiveId:p.id,PourFills:[{fill:true,path:[0,0,'L',1,0,1,1]}]}));
  return b;
};
test('只有物理双层但启用四层并走内层时，改变计划也不能放行',()=>{
  for(const n of [2,4]){
    const r=decideStack({scope:'existing',existingLayers:n,evidence:'sample'},conflict,{project:true});
    assert.equal(r.status,'BLOCKED');
    assert.deepEqual(r.counts,{planned:n,editor:4,enabled:4,physical:2,rules:2});
    assert.deepEqual(r.used,[1,15,16]);assert.equal(r.projection.count,1);
    assert.equal(r.projection.examples[0].xMil,40);
    assert.equal(r.projection.examples[0].yMil,60);
  }
  assert.equal(decideStack(decision,conflict,{partial:true}).status,'BLOCKED');
});
test('停用层不计数，隐藏层仍计数。空闲层、介质、丝印及多层焊盘不会虚增层数',()=>{
  const b=clean();
  b.layerList.push({id:45,type:'SIGNAL',layerStatus:0},{id:3,type:'SILKSCREEN',layerStatus:1});
  b.layerList[1].layerStatus=2;
  b.Polyline=[{Layer:11}];b.Fill=[{Layer:3}];
  const r=decideStack(decision,b);
  assert.deepEqual(r.active,[1,2]);assert.equal(r.status,'OK',JSON.stringify(r));
  b.layerList[1].layerStatus=0;assert.equal(decideStack(decision,b).status,'BLOCKED');
});
test('层号集合、规则与用层独立取证，任一证据缺测或冲突都不能通过',()=>{
  for(const key of ['copperCount','stack','layerList','rules','Line','Arc','Pour','Poured','Fill','Pad','Polyline']){
    const b=clean();delete b[key];
    assert.equal(decideStack(decision,b).status,'INCOMPLETE',key);
  }
  for(const k of ['Line','Arc','Fill','Pour','Poured','Polyline']){
    const b=clean();b[k].push({...conflict.Line[1]});
    assert.equal(decideStack(decision,b).status,'BLOCKED',k);
  }
  const b=clean();b.stack.layers[2].layerId=16;
  assert.equal(decideStack(decision,b).status,'BLOCKED');
  const c=clean();c.rules.name='四层板';assert.equal(decideStack(decision,c).status,'BLOCKED');
  c.rules.name='工厂定制';
  assert.equal(decideStack(decision,c).status,'INCOMPLETE');
  assert.equal(decideStack({...decision,ruleName:c.rules.name,ruleEvidence:'核对记录',ruleLayers:2},c).status,'INCOMPLETE');
  assert.equal(ruleLayerCount('4-Layer'),4);assert.equal(ruleLayerCount('双层板'),2);
  assert.equal(ruleLayerCount('线宽 4mil'),null);
});
test('合法四层允许内电层，不以有无走线推断层数，指定参考面禁止走线',()=>{
  const b=clean();
  b.copperCount=4;b.rules.name='4 Layers';
  for(const id of [15,16]){
    b.stack.layers.push({kind:'copper',layerId:id});
    b.layerList.push({id,type:id===15?'PLANE':'SIGNAL',layerStatus:2});
  }
  const r={scope:'existing',existingLayers:4,evidence:'sample',layerRoles:{15:'reference',16:'signal'},
    returnPath:{mode:'plane',net:'GND',layer:15,evidence:'reference review'}};
  assert.equal(decideStack(r,b).status,'INCOMPLETE');
  b.stack=JSON.parse(readFileSync(new URL('../examples/pcb-local.json',import.meta.url))).stack;
  r.physicalSpec=JSON.parse(readFileSync(new URL('../examples/pcb-local-stack.json',import.meta.url))).physicalSpec;
  assert.equal(decideStack(r,b).status,'OK');
  b.Line=[conflict.Line[1]];assert.equal(decideStack(r,b).status,'BLOCKED');
});
test('中文层数不能截断到个位，未知焊盘层和丢失工程身份不得放行',()=>{
  for(const [name,n] of [['十二层板',12],['二十二层',22],['三十二层',32],['Twenty-two Layers',22],['二十一层',null]]){
    assert.equal(ruleLayerCount(name),n);
  }
  const b=clean();b.rules.name='十二层板';
  assert.equal(decideStack(decision,b).status,'BLOCKED');
  const p=clean();p.Pad[0].Layer=12345;
  assert.equal(decideStack(decision,p).status,'BLOCKED');
  assert.equal(decideStack(decision,{...clean(),target:null}).status,'INCOMPLETE');
});
test('区分空记录、未填充的轮廓与回读的真实填充路径',()=>{
  for(const f of [null,{}, {fill:true,path:[]},{fill:true,path:[[]]}]){
    const b=clean();b.Poured[0].PourFills=[f];
    assert.equal(decideStack(decision,b).status,'INCOMPLETE');
  }
  const b=clean();b.Poured[0].PourFills[0].fill=false;
  assert.equal(decideStack(decision,b).status,'BLOCKED');
});
test('非空同网同层且有定义的实际填充才可验收，局部规划允许未铺铜',()=>{
  const b=clean();b.Poured[1].PourFills=[];
  assert.equal(decideStack(decision,b).status,'BLOCKED');
  assert.equal(decideStack(decision,b,{partial:true}).status,'OK');
  b.Poured[1].PourFills=[{}];b.Poured[1].Layer=1;
  assert.equal(decideStack(decision,b).status,'BLOCKED');
  b.Pour=[];b.Poured=[];
  assert.equal(decideStack(decision,b).status,'BLOCKED');
  assert.equal(decideStack({...decision,returnPath:{mode:'routed',net:'GND',evidence:'note'}},b).status,'BLOCKED');
});
test('实时采集和门禁共享同一判据，零 DRC、零飞线也能拦截层数异常',async()=>{
  const b=clean();
  const eda={pcb_Layer:{getTheNumberOfCopperLayers:()=>b.copperCount,getAllLayers:()=>b.layerList,getStackup:()=>b.stack},
    pcb_Drc:{getCurrentRuleConfiguration:()=>b.rules,checkDetailed:()=>({state:'passed',failedItems:0,totalCount:0,groups:[]})},
    pcb_Document:{getRatlines:()=>({total:0,items:[],hasMore:false})}};
  for(const k of ['Line','Arc','Pad','Via','Polyline','Pour','Poured','Fill']){
    eda['pcb_Primitive'+k]={getAll:()=> (b[k]??[]).map(row=>new Proxy({},{
      get:(_,field)=>()=>field==='getState_PrimitiveId'?row.id:row[field.slice(9)]}))};
  }
  const cli={server:{version:'demo'},session:{sessionId:'demo'},requireDocument:async()=>b.target,
    exec:code=>Function('eda','EPCB_LayerId','return (async()=>{'+code+'})()')(eda,{MULTI:12})};
  // Physical checks alone no longer certify assembly in 2.3.
  assert.equal((await checkBoard(cli,{decision})).verdict,'INCOMPLETE');
  assert.equal((await checkBoard(cli,{})).verdict,'INCOMPLETE');
  b.copperCount=4;
  const check=await checkBoard(cli,{decision,partial:true});
  assert.equal(check.verdict,'FAIL');assert.equal(check.stack.counts.editor,4);
  eda.pcb_Layer.getTheNumberOfCopperLayers=()=>{throw Error('API unavailable')};
  assert.equal(inspectLayers(await readLayerFacts(eda),decision).status,'INCOMPLETE');
  assert.equal((await checkBoard(cli,{decision})).verdict,'INCOMPLETE');
});
test('路由进度绑定实际铜层配置，层数改变即失效',()=>{
  const b={...clean(),Component:[{id:'component'}]};
  const state=advance(null,b,'confirm','sample',['GND']);
  b.copperCount=4;
  assert.equal(advance(state,b,'status').stage,'stale');
  assert.throws(()=>advance(state,b,'done','sample','GND'));
});
test('通用桥接阻断内置自动布线和整板导入，允许读日志，未核验画线拒绝执行',async()=>{
  const calls=[],cli=await connect({sessionId:'demo',mcp:{command:async p=>{calls.push(p);return [{sessionId:'demo'}]}}});
  for(const code of ['eda.pcb_Document.autoRouting()','eda.pcb_Document["startAutoRouting"]({})',
    'eda.pcb_Document.importAutoRouteJsonFile(file)','eda.pcb_Document.importAutoRouteSesFile(file)'])
    await assert.rejects(cli.exec(code),/整板自动布线/);
  assert.deepEqual(calls,['session.list']);
  assert.doesNotThrow(()=>checkRoutingCall('return eda.pcb_Document.getAutoJobLog(jobId)'));
  assert.throws(()=>checkRoutingCall('return eda.pcb_PrimitiveLine.create(opts)'),/pcb-commit/);
  const record={...decision,method:'board-auto',autoAuthorization:{approved:true,projectId:'demo',documentId:'wrong',
    layers:[1,2],scope:'sample',source:'sample'}};
  assert.equal(decideStack(record,clean()).status,'BLOCKED');
});
test('独立四元组不要拼成并不存在的斜线。SVG 交叉核对保留重复线与组 ID',()=>{
  const wires=canvasWires([{id:'w',net:'FB',line:[50,10,50,20,5,10,50,10]}]);
  assert.equal(wires.length,2);
  const svg='<polyline points="50 -20 50 -10" data-group-id="w" c_partid="wire"/><polyline points="5 -10 50 -10" data-group-id="w" c_partid="wire"/>';
  assert.equal(checkSvg(wires,svg).ok,true);
  assert.equal(checkSvg(wires,svg.replace('5 -10','6 -10')).ok,false);
  assert.equal(checkSvg(wires,svg.replace('id="w"','id="q"')).ok,false);
});
test('同组回描、网名压自身导线分别定位，建议仅移动标注，线组试排去重',()=>{
  const label={text:'FB',size:10,x:70,y:80,align:5};
  const w={id:'a',net:'FB',line:[10,80,120,80,120,80,10,80],labels:[label]};
  const sheet={wires:canvasWires([w]),lines:[],parts:[],flags:[],texts:[],width:140,height:140};
  const r=checkWireDrawing(sheet);
  assert.equal(r.retraced[0].duplicates,1);assert.equal(r.overprints.length,1);
  const [x,y]=r.overprints[0].suggestedAnchor;
  assert.equal(label.y,80);sheet.wires[0].labels=[{...label,x,y}];
  assert.equal(checkWireDrawing(sheet).overprints.length,0);
  assert.deepEqual(uniqueBranches([[0,10],[40,10],[10,10],[10,0]]),[[0,10,10,10],[10,10,40,10],[10,0,10,10]]);
});
test('拦截部分重描，普通 T 形与共享端点正常，父组变换须重新核对',()=>{
  const sheet={lines:[],parts:[],flags:[],texts:[],width:240,height:240};
  const retraced=line=>checkWireDrawing({...sheet,wires:canvasWires([{id:'w',line}])}).retraced;
  assert.deepEqual(retraced([10,80,120,80,120,80,40,80])[0].partial,[[40,80,120,80]]);
  assert.deepEqual(retraced([30,10,30,80,30,70,30,100])[0].partial,[[30,70,30,80]]);
  assert.deepEqual(retraced([10,80,40,80,40,80,80,80,40,80,40,120]),[]);
  const wires=canvasWires([{id:'w',line:[10,80,120,80]}]);
  const tag='<polyline points="10 -80 120 -80" c_partid="wire" data-group-id="w"/>';
  assert.equal(checkSvg(wires,'<svg><g transform="translate(40,0)"><g>'+tag+'</g></g></svg>').ok,false);
  assert.equal(checkSvg(wires,'<svg><g transform="translate(40,0)"></g>'+tag+'</svg>').ok,true);
});
test('发布包示例独立返回阻断，检索区分公开合成示例',()=>{
  const run=(...args)=>spawnSync(process.execPath,args,{cwd:fileURLToPath(new URL('..',import.meta.url)),encoding:'utf8'});
  const bad=run('tools/pcb-plan.mjs','stack','examples/pcb-stack.json','--snapshot','examples/pcb-layer-conflict.json');
  assert.equal(bad.status,1);assert.equal(JSON.parse(bad.stdout).projection.count,1);
  for(const tool of ['knowledge','sch-layout']){
    const p=run('tools/'+tool+'.mjs','search','empty-key','--demo');
    const r=JSON.parse(p.stdout);assert.equal(r.synthetic,true);assert.equal(r.matches,0);
  }
});
