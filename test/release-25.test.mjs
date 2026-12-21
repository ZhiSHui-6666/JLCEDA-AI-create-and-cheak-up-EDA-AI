import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdirSync,mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {planBranch,signalLayers,survey,withLedger,searchStats} from '../lib/pcb-strategy.mjs';
import {compare,highSpeed} from '../lib/pcb-repair.mjs';
import {checkRoutingCall} from '../lib/mcp-http.mjs';
import {copperReview} from '../lib/pcb-copper.mjs';
import {audit} from '../tools/pcb-work.mjs';
import {verifyPage,compactFrames,coverage,withTitle} from '../lib/sch-page.mjs';

const read=name=>JSON.parse(readFileSync(new URL('../examples/pcb-'+name+'.json',import.meta.url)));
const b=read('local'),s=read('local-stack'),p=read('branch');
const line=(id,Net,Layer,x,y,u,v)=>({id,Net,Layer,StartX:x,StartY:y,EndX:u,EndY:v,LineWidth:5,PrimitiveLock:false});
test('资源顺序保留供电和时钟，层别须有物理与策略双重证据',()=>{
  const board=structuredClone(b);
  for(const net of ['GND','CLK_P'])board.rats.items.push({...board.rats.items[0],net});
  board.rats.total=3;
  const r=survey(board,s);
  assert.deepEqual(r.layers,[1,16,2]);
  assert.deepEqual(r.rank.map(n=>n.net),['GND','CLK_P','DATA']);
  assert.deepEqual(signalLayers(b,{...s,layerRoles:{15:'reference',16:'power-plane'}}),[1,2]);
  assert.throws(()=>planBranch(b,s,{...p,layers:[1,15]},{}),/信号层/);
  assert.throws(()=>planBranch(b,s,{...p,viaKeepouts:[]},{}),/viaKeepouts/);
  assert.throws(()=>planBranch(b,s,{...p,start:[32,60,1]},{}),/端点/);
  board.rats.hasMore=true;
  assert.throws(()=>survey(board,s),/飞线/);
});
test('跨层候选避开底层保留通道，持久化预算复用，越界或改变障碍后不沿用结果',t=>{
  const base=join(process.cwd(),'_artifacts/demo');
  mkdirSync(base,{recursive:true});
  const dir=mkdtempSync(join(base,'route-test-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'preview.route-state.json');
  const run=(input=p)=>withLedger(file,ledger=>planBranch(b,s,input,ledger));
  const first=run();
  assert.equal(first.status,'PREVIEW');assert.ok(first.points.some(a=>a[2]===16));
  assert.equal(first.vias.length,2);assert.ok(first.expanded<=p.maxStates);
  const cached=run();
  assert.ok(cached.cached);assert.equal(cached.expanded,0);
  const stats=searchStats(JSON.parse(readFileSync(file,'utf8')));
  assert.equal(stats.expanded,first.expanded);assert.equal(stats.searches,1);assert.equal(stats.reused,1);
  assert.throws(()=>planBranch({...b,Polyline:[{Layer:11,Polygon:{polygon:['R',0,120,295,120,0,0]}}]},s,p,{}),/板框/);
  assert.equal(run({...p,obstacles:[{box:[20,50,40,70]}]}).status,'BLOCKED');
  assert.throws(()=>run({...p,bounds:[35,0,300,100]}),/局部边界/);
});
test('调整网格和扩大窗口不能重置耗尽的预算',()=>{
  const state={};
  const r=planBranch(b,s,{...p,maxStates:1},state);
  assert.equal(r.status,'BLOCKED');assert.equal(r.expanded,1);
  const retry=planBranch(b,s,{...p,grids:[5],bounds:[0,0,300,130]},state);
  assert.equal(retry.expanded,0);assert.match(retry.reason,/预算/);
});
test('局部候选冻结未列明对象，保留锁，拒绝先删后补、扩大范围、长度倒退和新增飞线',()=>{
  const before={...b,Line:[...b.Line,line('a','DATA',16,60,30,100,30)]};
  const after=structuredClone(before);
  after.Line[1].EndX=105;
  const rules={nets:['DATA'],layers:[16],bounds:[40,10,180,80],ids:['a']};
  assert.equal(compare(before,after,rules).status,'SCOPE-ONLY');
  for(const extra of [{ids:[]},{bounds:[61,0,150,100]},{layers:[2]},{frozen:['DATA']},{pairs:[['DATA','COMP']]}])
    assert.equal(compare(before,after,{...rules,...extra}).status,'BLOCKED');
  assert.equal(compare(before,b,rules).status,'BLOCKED');
  after.Line[1].EndX=165;
  assert.equal(compare(before,after,rules).growth.length,1);
  after.Line.push(line('b','NEW',16,20,30,90,30));
  assert.deepEqual(compare(before,after,rules).newRoutes,['NEW']);
  assert.deepEqual(compare(before,after,rules).changedRoutes,['DATA']);
  after.Line[0].StartY=1;after.rats.items.push({...b.rats.items[0]});after.rats.total++;
  const r=compare(before,after,rules);
  assert.ok(r.issues.some(x=>x.includes('锁'))&&r.issues.some(x=>x.includes('未连')));
  assert.throws(()=>compare(before,{...after,target:{}},rules),/快照/);
});
test('跨层时钟逐接收端比较路径，缺时序预算不能放行',()=>{
  const board={...b,Pad:[],Line:[],Component:[{id:'a',Designator:'U1'},{id:'b',Designator:'U2'}]};
  for(const [i,net] of ['CK_P','CK_N'].entries()){
    const layer=i?16:1;
    for(const [ref,x] of [['a',10],['b',110+i*20]])board.Pad.push({id:ref+'-'+i,Net:net,Layer:layer,X:x,Y:i*50,PadNumber:i+1});
    board.Line.push(line('tr'+i,net,layer,10,i*50,110+i*20,i*50));
  }
  const spec={p:'CK_P',n:'CK_N',source:['U1.1','U1.2'],targets:[['U2.1','U2.2']]};
  assert.ok(highSpeed(board,{pairs:[spec]}).missing.length);
  const r=highSpeed(board,{pairs:[{...spec,maxDeltaMm:.1}]});
  assert.equal(r.pairs[0].branches[0].deltaMm,.51);
  assert.equal(r.issues.length,2);
  assert.ok(highSpeed(board,{pairs:[{...spec,source:['U9.1','U9.2']}]}).missing.some(x=>x.includes('源焊盘')));
});
test('DRC 汇总冲突仍输出内层直角，未关联制造文件不能宣称有平面',async()=>{
  const r=await audit({...b,Line:[line('x','DATA',16,5,5,80,5),line('y','DATA',16,80,5,80,80)],
    drc:{...b.drc,groups:[{name:'Connection Error',count:22}]}},s);
  assert.equal(r.drc.connection,1);assert.ok(r.drc.missing.length);
  assert.equal(r.geometry.byLayer[16],1);assert.equal(r.geometry.byType.bend,1);
  assert.ok(r.copper.missing.length);assert.equal(r.status,'BLOCKED');
});
test('热焊盘、采样、开关节点和敏感铜区分别审查',()=>{
  const common={layer:1,evidence:'合成示例',anchors:['source']};
  const r=copperReview(b,{...s,copperPlan:[
    {...common,role:'thermal',net:'DATA',sense:'source'},
    {...common,role:'switch',net:'SW'},{...common,role:'power',net:'VREF'}]});
  assert.match(r.missing.join(),/热焊盘/);
  for(const k of ['采样点','限面积','敏感节点','锚点网络'])assert.ok(r.issues.some(x=>x.includes(k)));
});
test('通用写入入口拒绝批量清除与导入，读取仍可执行',()=>{
  for(const src of ['eda.pcb_PrimitiveLine.delete(ids)','pcb_PrimitiveVia["remove"](id)',
    'eda.pcb_PrimitivePour.clear()','eda.sch_SourcePrimitiveWire.removePinWires(opts)','importAutoRouteSesFile()'])
    assert.throws(()=>checkRoutingCall(src),/禁止/);
  checkRoutingCall('return await eda.pcb_PrimitiveLine.getAll()');
});
for(const [width,height] of [[1170,827],[1654,1170]])test('实际模板标题栏与图幅匹配 '+width,()=>{
  const svg='<svg viewBox="0 -'+height+' '+width+' '+height+'">'+[width-710,width-360].map((x,i)=>
    '<rect id="table-main-e'+i+'-fill-rect" x="'+x+'" y="-190" width="350" height="180"/>').join('')+'</svg>';
  const d=withTitle({area:[0,0,width,height],blocks:[{box:[30,220,width-30,height-30]}]},svg);
  assert.deepEqual(verifyPage({width,height},d,svg).actual,[width-710,10,width-10,190]);
  assert.throws(()=>verifyPage({width,height},{...d,keepouts:[[width-160,0,width,120]]},svg),/禁区/);
  assert.throws(()=>withTitle(d,svg.replaceAll('table-main','other')),/唯一/);
  assert.throws(()=>withTitle(d,svg.replace('<rect','<g transform="scale(2)"><rect')),/变换/);
});
test('框覆盖扣除重复禁区，空白回收保留锁定框',()=>{
  const d={area:[0,0,800,600],keepouts:[[520,0,800,130]],blocks:[{parts:[]},{parts:[]}]};
  const boxes=[[30,30,330,570],[410,160,770,570]];
  const a=coverage(d,boxes),c=coverage(d,compactFrames(d,boxes));
  assert.ok(c.framePercent>a.framePercent&&c.framePercent<=100);
  assert.deepEqual(coverage({...d,keepouts:[...d.keepouts,...d.keepouts]},boxes),a);
  d.blocks[0].locked=true;assert.deepEqual(compactFrames(d,boxes),boxes);
});
