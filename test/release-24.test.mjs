import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {batch,place,route} from '../tools/pcb-plan.mjs';
import {planeFilter} from '../lib/pcb-plane.mjs';
import {checkDevices,edgeMil} from '../lib/pcb-device.mjs';
import {checkParts} from '../tools/pcb-preflight.mjs';
import {advance} from '../tools/pcb-progress.mjs';
import {bindEvidence,reviewQuality} from '../lib/pcb-quality.mjs';
import {qualitySummary} from '../tools/pcb-quality.mjs';
import {sample} from '../examples/pcb-assembly.mjs';
const load=name=>JSON.parse(readFileSync(new URL('../examples/'+name+'.json',import.meta.url),'utf8'));
const codes=r=>r.issues.map(i=>i.code);
const rule={capacitors:{C8:{mpn:'SAMPLE-CAP',uF:10,dielectric:'X7R',evidence:'synthetic'}}};

function buck(){
  const b={Component:[],Pad:[],Via:[]};
  const part=(ref,mpn,pins)=>{
    b.Component.push({ManufacturerId:mpn,Designator:ref,id:ref,Pads:pins.map(([num])=>({primitiveId:'p'+num}))});
    for(const [num,net,x,y] of pins)b.Pad.push({id:ref+'p'+num,PadNumber:String(num),Net:net,
      X:x,Y:y,Pad:['RECT',20,20,0],Rotation:0,Layer:1});
  };
  part('U9','TPS5430QDDARQ1',[[7,'VIN_A',0,0],[6,'RET',100,0],[1,'BST_A',0,100],
    [8,'SW_A',100,100],[4,'SENSE_A',200,0]]);
  part('C8','SAMPLE-CAP',[[1,'VIN_A',0,50],[2,'RET',100,50]]);
  return b;
}
function verify(b,q=rule){
  const r={issues:[],warnings:[],missing:[]};
  const owners=new Map(b.Component.flatMap(c=>c.Pads.map(p=>[c.id+p.primitiveId,{ref:c.Designator}])));
  checkDevices(b,q,r,owners);
  return r;
}
test('独立器件要求按型号、实际脚号及两端铜边核验，不依赖 U1 或默认网名',()=>{
  const b=buck(),ok=verify(b);
  assert.equal(ok.deviceChecks[0].bypass[0].vinEdgeMm,.762);
  assert.deepEqual(ok.issues,[]);assert.deepEqual(ok.missing,[]);
  for(const key of ['mpn','uF','evidence','dielectric']){
    const cfg=structuredClone(rule); delete cfg.capacitors.C8[key];
    assert.ok(verify(b,cfg).missing.length);
  }
  b.Pad.at(-1).Y+=10;
  assert.ok(codes(verify(b)).includes('BYPASS_GAP'));
  b.Pad.at(-1).Net='OTHER';
  assert.ok(verify(b).missing.length);
});
test('测量模式、空预算与并联直插电容不能掩盖远端旁路或关键网换层',()=>{
  const b=buck();
  b.Component.push({id:'C9',Designator:'C9',Pads:b.Component[1].Pads});
  b.Pad.push(...b.Pad.slice(-2).map(p=>({...p,id:p.id.replace('C8','C9'),Layer:12,Y:400})));
  b.Pad[5].Y=500;
  b.Via.push({Net:'SW_A'});
  const q={...rule,nets:{},modules:[{name:'A',refs:['C8','U9'],links:[{from:'U9.7',to:'C8.1',measureOnly:true}]}]};
  const r=verify(b,q);
  assert.deepEqual(codes(r),['BYPASS_GAP','LOCAL_VIA_BUDGET']);
  q.nets.SW_A={maxVias:1,evidence:'sample project'};
  assert.deepEqual(codes(verify(b,q)),['BYPASS_GAP']);
  q.nets.SW_A.maxVias=0;
  const full=reviewQuality({...b,unit:'mil',Line:[],Arc:[]},{quality:q},true);
  assert.ok(codes(full).includes('VIA_BUDGET'));
  assert.ok(codes(full).includes('BYPASS_GAP'));
});
test('仪放只给旁路提示，增益网实际换层需有依据',()=>{
  const b=buck();b.Component[0].ManufacturerId='INA333AIDGKR';b.Pad[4].Net='RET';
  b.Via.push({Net:'BST_A'});
  const r=verify(b);
  assert.equal(r.warnings[0].code,'REVIEW_BYPASS');
  assert.equal(r.issues[0].role,'RG1');
  assert.ok(!codes(r).includes('BYPASS_GAP'));
});
test('轴向胶囊与矩形净距计入旋转，未知形状不猜值',()=>{
  const p={X:0,Y:0,Pad:['OVAL',20,60],Rotation:90};
  const q={X:50,Y:0,Pad:['RECT',20,20,0],Rotation:0};
  assert.equal(edgeMil(p,q),10);
  assert.equal(edgeMil({...p,Rotation:0},q),30);
  assert.equal(edgeMil({...p,Rotation:30},q),null);
});
test('布置前按库和封装去重样本，空记录和缺型号不可放行',()=>{
  const p={uuid:'device',libraryUuid:'lib',footprintUuid:'foot',manufacturerId:'m',supplierId:'s'};
  const result=checkParts({C1:p,C2:p,C3:{...p,libraryUuid:'else'},C4:{}});
  assert.equal(result.samples.length,2);assert.equal(result.missing.length,1);
  assert.throws(()=>checkParts({}));
});
test('换厂商型号或改焊盘编号后，旧布局确认和逐网进度失效',()=>{
  const b=sample(),record=load('pcb-quality-stack');
  const s=advance(null,b,'confirm','fixture',['OUT'],record);
  for(const change of [x=>x.Component[0].ManufacturerId='OTHER',x=>x.Pad[0].PadNumber='2']){
    const next=structuredClone(b);change(next);
    next.assembly=bindEvidence(next,next.assembly.data);
    assert.equal(advance(s,next,'status').stage,'stale');
    assert.throws(()=>advance(s,next,'done','fixture','OUT',record),/布局未确认或已变化/);
  }
});
test('试排按每个角度输出最优位置，并先剔除超出项目脚距的候选',()=>{
  const p=load('pcb-place');const r=place(p);
  assert.equal(r.bestByAngle.length,4);
  p.links[0].maxMil=1;
  assert.throws(()=>place(p));
  p.links[0].evidence='fixture';
  const bad=place(p);assert.ok(bad.reject.span>0);assert.equal(bad.status,'BLOCKED');
});
test('单分支批量去重、先筛选非法端点，优先原层并限制返回数量',()=>{
  const p=load('pcb-batch');p.obstacles=[];
  const r=batch(p);
  assert.equal(r.attempts,3);assert.equal(r.candidates.length,3);
  assert.equal(r.rejected['重复端点'],1);
  assert.equal(r.rejected['端点超界或被障碍覆盖'],1);
  for(const c of r.candidates){
    assert.equal(c.vias.length,0);assert.deepEqual(c.points[0],p.start);
    assert.ok(p.ends.some(x=>JSON.stringify(x)===JSON.stringify(c.points.at(-1))));
  }
  assert.throws(()=>batch({...p,nets:['OTHER']}));
  assert.throws(()=>batch({...p,ends:new Array(65).fill(p.start)}));
  assert.equal(batch({...p,viaKeepouts:[]}).status,'BLOCKED');
});
test('预算共享，连续三次同因无路退出，跨层时不丢失首次换层端点',()=>{
  const p=load('pcb-batch');
  p.ends=[[290,100,1],[310,110,1],[320,120,1],[330,130,1]];
  p.obstacles=[{box:[71,0,80,300]}];p.layers=[1];
  const r=batch(p);assert.equal(r.status,'BLOCKED');
  assert.match(r.stop,/连续三次/);assert.equal(r.attempts,3);
  const tiny=batch({...p,maxStates:1});
  assert.equal(tiny.expanded,1);assert.equal(tiny.attempts,1);
  const two=load('pcb-route');const {end,...q}=two;
  const trial=batch({...q,ends:[end],maxStates:50000});
  assert.equal(trial.status,'PREVIEW');assert.equal(trial.candidates[0].vias.length,2);
  assert.equal(batch({...q,ends:[end],maxVias:0}).status,'BLOCKED');
});
test('单端点与多个端点共用换层硬预算，提前结束明确报告尚未试算的端点',()=>{
  const p=load('pcb-route');
  for(const maxVias of [0,1])assert.equal(route({...p,maxVias}).status,'BLOCKED');
  assert.equal(route({...p,maxVias:2}).vias.length,2);
  assert.throws(()=>route({...p,maxVias:-1}));
  assert.equal(route({...p,end:[400,100,2],maxVias:0}).reason,'换层预算不足');
  const r=batch(load('pcb-batch'));
  assert.ok(r.untried>0);assert.notEqual(r.stop,'候选已检查');
});
test('障碍条带索引与精确全扫结果相同，跨条带的线不能穿过细障碍',()=>{
  const input=load('pcb-route'),far=Array.from({length:32},(_,i)=>({box:[650,i,680,i+1]}));
  const st=route(input);
  assert.deepEqual(route({...input,obstacles:input.obstacles.concat(far)}),st);
  const q={...input,layers:[1],obstacles:[...far,{box:[0,155,500,156]}]};
  assert.equal(route(q).status,'BLOCKED');
});
test('主铜区按 10 mil 坐标筛选同网过孔，排除挖空、独立填充及无效锚点',()=>{
  const target={projectId:'p',documentId:'doc'},plane={...target,layer:2,anchor:[40,100]};
  const loop=(x,y,d)=>[x,y,'L',x+d,y,x+d,y+d,x,y+d,x,y];
  const snapshot={unit:'mil',target,Pour:[{id:'p',Layer:2,Net:'DEMO'}],Pad:[],
    Via:[40,100,200,340].map(X=>({X,Y:100,ViaType:0,Net:'DEMO'})),
    Poured:[{Layer:2,PourPrimitiveId:'p',PourFills:[{fill:true,lineWidth:0,path:[loop(0,0,28),loop(8,8,4)]},
      {fill:true,lineWidth:0,path:loop(30,5,12)}]}]};
  const ok=planeFilter(snapshot,'DEMO',plane);
  assert.ok(ok([200,100]));assert.ok(!ok([100,100])&&!ok([340,100])&&!ok([120,160]));
  assert.throws(()=>planeFilter(snapshot,'DEMO',{...plane,documentId:'other'}));
  assert.throws(()=>planeFilter(snapshot,'DEMO',{...plane,anchor:[100,100]}));
  const p={...load('pcb-batch'),plane,ends:[[200,100,1],[100,100,1],[340,100,1]],obstacles:[]};
  assert.throws(()=>batch(p));
  assert.equal(batch(p,snapshot).eligible,1);
});
test('封装孔审批不能由 approved 自证，人工摘要与当前工艺和钢网绑定',()=>{
  const b=sample(true);
  b.Via[0].id='T1h';b.Component[0].Pads.push({primitiveId:'h'});
  b.assembly.data.fp.T1+='\n{"type":"VIA","id":"h"}||{"centerX":0,"centerY":0,"holeDiameter":12,"viaDiameter":24}|';
  b.assembly=bindEvidence(b,b.assembly.data);
  const e={viaId:'T1h',padId:'T1p',projectId:'demo',documentId:'demo-page',net:'OUT',
    xMil:100,yMil:100,holeMil:12,diameterMil:24,approved:true,process:'fixture',
    evidence:'fixture document',reviewer:'fixture operator',stencil:'test window'};
  const check=()=>reviewQuality(b,{quality:{viaExceptions:[e]}});
  const prior=process.env.CLI_EDA_VIA_APPROVALS;
  try{
    delete process.env.CLI_EDA_VIA_APPROVALS;
    const r=check();
    assert.equal(qualitySummary(r).approvalPending,1);assert.ok(r.missing.length);
    const w=r.warnings.find(w=>w.code==='VIA_APPROVAL_PENDING');
    process.env.CLI_EDA_VIA_APPROVALS=w.approval.digest;
    const approved=check();
    assert.equal(approved.missing.length,0);assert.ok(codes(approved).includes('BODY_CLASH'));
    e.stencil='other';assert.ok(check().missing.length);
    e.stencil='test window';e.evidence='待确认';assert.ok(check().missing.length);
  }finally{if(prior===undefined)delete process.env.CLI_EDA_VIA_APPROVALS;else process.env.CLI_EDA_VIA_APPROVALS=prior}
});
