import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {copperReview} from '../lib/pcb-copper.mjs';
import {planReview,draftCopper,reservedFor} from '../lib/copper-plan.mjs';
import {findCases,copperData,inferRole} from '../lib/copper-library.mjs';
import {bindEvidence} from '../lib/pcb-quality.mjs';
import {startSurvey,routeEvidence} from '../lib/pcb-session.mjs';
import {placeWithCopper} from '../tools/pcb-plan.mjs';
import {planBranch} from '../lib/pcb-strategy.mjs';

const read=id=>JSON.parse(readFileSync(new URL('../examples/pcb-'+id+'.json',import.meta.url),'utf8'));
const sample=()=>[read('copper'),read('copper-stack')];
const reason=(r,code)=>assert.ok([...r.issues,...r.missing].some(m=>m.startsWith(code+' ')),code+' '+JSON.stringify(r));
const good=r=>assert.deepEqual([...r.issues,...r.missing],[]);
function region(x,y,u,v){
  const draw=(a,b,d)=>'G01X'+Math.round(a*1e5)+'Y'+Math.round(b*1e5)+'D0'+d+'*';
  return ['G36*',draw(x,y,2),draw(u,y,1),draw(u,v,1),draw(x,v,1),draw(x,y,1),'G37*'].join('\n');
}
const metric=g=>'%MOMM*%\n%FSLAX45Y45*%\n'+g+'\nM02*\n';
const cut=(...args)=>'\n%LPC*%\n'+region(...args);
function fixture(top=region(1,2,9,7),inner=region(0,0,12,12)){
  const [b,s]=sample();
  b.Pour.push({id:'zone',Layer:1,Net:'VTT'});
  b.Poured.push({Layer:1,PourPrimitiveId:'zone',PourFills:[{fill:true,path:[4,8,'L',35,8,35,27,4,27,4,8]}]});
  // Only synthetic in-memory ZIP bytes. Do not require a client or project path.
  const make=spawnSync(process.env.CLI_EDA_PYTHON||'python',['-I','-B','-c',[
    'import io,json,sys,zipfile','buf=io.BytesIO()','with zipfile.ZipFile(buf,"w") as z:',
    ' for k,v in json.load(sys.stdin).items(): z.writestr(k,v)','sys.stdout.buffer.write(buf.getvalue())'
  ].join('\n')],{input:JSON.stringify({'sample.GTL':metric(top),'sample.G1':metric(inner)})});
  assert.equal(make.status,0,make.stderr?.toString());
  b.assembly=bindEvidence(b,{gerber:make.stdout.toString('base64')});
  return [b,s];
}
test('脱敏定义可追溯，分散取样，不把缺失案例说成已验证',()=>{
  const db=copperData('cases');
  assert.equal(db.cases.length,187);
  assert.equal(new Set(db.cases.map(t=>t.source)).size,8);
  assert.equal(new Set(db.cases.map(t=>t.id)).size,187);
  assert.equal(new Set(findCases().items.map(t=>t.source)).size,3);
  assert.equal(findCases('DDR3').matches,0);
  assert.equal(findCases('',undefined,3,{layers:2,layer:1}).matches,1);
  assert.equal(inferRole('NET_0001'),'unknown');
  assert.deepEqual(['VTT','VREF','BUCK_SW','AGND'].map(inferRole),['power','sensitive','switch','reference']);
  assert.ok(copperData('rules').every(r=>copperData('counterexamples').some(t=>t.code===r.why)));
});

const negative={
  PLAN_MISSING(b,s){delete s.copperPlan;return planReview(b,s,'plan')},
  PRIORITY(b,s){
    s.copperPlan.push({...s.copperPlan[1],net:'VDD',role:'power'});
    return planReview(b,s,'plan');
  },
  RESERVED(b,s){b.Line[0].EndY=185;return planReview(b,s)},
  THERMAL_NET(b,s){
    s.copperPlan.push({role:'thermal',net:'GND',layer:1,pad:'reg',anchors:['reg'],minMm2:1,
      process:'fixture',evidence:'fixture',zoneMil:[0,0,20,20]});return planReview(b,s);
  },
  SENSITIVE(b,s){s.copperPlan.push({role:'sensitive',net:'VREF',layer:1,anchors:['fb'],evidence:'fixture',zoneMil:[0,0,10,10]});
    s.copperTraces=[];return planReview(b,s,'plan')},
  SENSE_ANCHOR(b,s){s.copperPlan[1].sense='term';return planReview(b,s)},
  STITCH(b,s){Object.assign(s.copperPlan[0],{maxVias:0,zoneMil:[5,5,500,500]});return planReview(b,s)},
  EMPTY(){const [b,s]=fixture();b.Poured[0].PourFills=[];return planReview(b,s,'final')},
  DISCONNECTED(){return copperReview(...fixture(region(1,2,9,7)+cut(4,1,5,8)))},
  ISLAND(){return copperReview(...fixture(region(1,2,9,7)+'\n'+region(11,2,12,3)))},
  NECK(){
    const r=copperReview(...fixture(region(1,2,9,7)+cut(4,2,5,4.95)+cut(4,5.22,5,7)));
    assert.ok(r.results.find(t=>t.net==='VTT').areaMm2>12);
    assert.ok(!r.issues.some(t=>t.startsWith('DISCONNECTED')));return r;
  },
  REFERENCE_SPLIT(){
    const r=copperReview(...fixture(undefined,region(0,0,12,12)+cut(5,7,6,9)));
    assert.equal(r.layers.find(t=>t.layer===15).floatingRegions,0);return r;
  },
  SW_AREA(){
    const [b,s]=fixture();
    Object.assign(s.copperPlan[1],{role:'switch',minMm2:undefined,maxMm2:10,net:'SW'});
    b.Pour[0].Net='SW';for(const a of b.Pad)if(a.Net==='VTT')a.Net='SW';
    b.assembly=bindEvidence(b,b.assembly.data);return copperReview(b,s);
  },
  STALE(){const [b,s]=fixture();b.Poured[0].PourFills[0].path[0]+=1;return copperReview(b,s)}
};
for(const row of copperData('counterexamples'))test(row.code+' '+row.failure,()=>{
  assert.ok(row.fix);reason(negative[row.code](...sample()),row.code);
});
test('四层板窄路检测、信号投影和真实锚点正例，缺测不当通过',()=>{
  const [b,s]=fixture();
  const result=copperReview(b,s);good(result);
  assert.equal(result.layers.reduce((t,r)=>t+r.checked,0),2);
  delete b.assembly;assert.ok(copperReview(b,s).missing.length);
});
test('布局前不强求未来的孔，终检不接受文字替代锚点',()=>{
  const [b,s]=sample(),ref=s.copperPlan[0];
  ref.anchors=[];ref.anchorIntent='planned via';b.Via=[];
  good(planReview(b,s,'plan'));good(planReview(b,s));
  reason(planReview(b,s,'final'),'PLAN_MISSING');
  const {draft,candidates}=draftCopper(b,{returnPath:s.returnPath});
  assert.deepEqual(draft.copperPlan[0].anchors,[]);
  assert.ok(candidates.some(t=>t.net==='VTT'));
  reason(planReview(b,draft,'plan'),'PLAN_MISSING');
});
test('双层显式走线回流可不灌铜，空计划不得覆盖默认双面地',()=>{
  const [b]=sample();
  b.stack.layers=[{kind:'copper',layerId:1},{kind:'copper',layerId:2}];
  b.Pad=[];b.Via=[];b.Line=[{Net:'GND',Layer:1}];b.copperCount=2;
  const s={copperPlan:[],returnPath:{net:'GND',mode:'routed',evidence:'fixture short return'}};
  good(planReview(b,s));delete s.returnPath;reason(planReview(b,s),'PLAN_MISSING');
});
test('引擎绕开专用区，诊断可用，缺计划不得提交',()=>{
  const b=read('local'),s=read('local-stack'),p=read('branch'),state={};
  const result=startSurvey(state,b,s,p);assert.equal(result.copper,'INCOMPLETE');
  state.survey.assembly='OK';assert.match(routeEvidence(state,b,s),/铺铜/);
  s.copperPlan=[{net:'VCC',layer:16,exclusiveMil:p.bounds}];
  assert.equal(reservedFor(s,'VCC').obstacles.length,0);
  assert.equal(reservedFor(s,p.net).viaKeepouts.length,1);
  assert.notEqual(planBranch(b,s,p,{}).status,'PREVIEW');
});

test('前置试排确实排除侵占供电区的中心，未登记不返回正式候选',()=>{
  const [b,s]=sample(),part=read('place');
  part.centers=[[300,200],[450,300]];
  const r=placeWithCopper(part,b,s);
  assert.equal(r.status,'PREVIEW');assert.ok(r.reject.collision>0);
  assert.ok(r.candidates.every(t=>t.center[0]===450));
  delete s.copperPlan;
  assert.equal(placeWithCopper(part,b,s).status,'INCOMPLETE');
});
test('DDR 供电和基准不会被当作高速走线，修改区域后重新检查锚点',()=>{
  const [b,s]=sample();
  b.Pad.find(a=>a.id==='fb').Net='DDR_VREF';s.copperTraces[0].net='DDR_VREF';
  assert.ok(!planReview(b,s,'final').missing.some(m=>m.includes('DDR_VREF')));
  s.copperPlan[1].zoneMil=[0,0,10,10];reason(planReview(b,s),'RESERVED');
});

test('高速换层只放过已核回流的端点圆形避空，邻接缺口仍拒绝',()=>{
  function transition(slot=''){
    const anti='\n%ADD11C,0.60*%\nG54D11*\n%LPC*%\nG01X812800Y838200D03*'+
      '\n%ADD12C,0.4064*%\nG54D12*\n%LPD*%\nG01X812800Y838200D03*';
    const [b,s]=fixture(undefined,region(0,0,12,12)+anti+slot);
    b.Line.push({...b.Line[0],id:'inner',Layer:16,StartX:320,EndY:410});
    b.Via.push({id:'turn',Net:'DDR_DQ0',X:320,Y:330,Diameter:16,ViaType:0},
      {id:'ret',Net:'GND',X:350,Y:330,Diameter:16,ViaType:0});
    b.assembly=bindEvidence(b,b.assembly.data);
    s.copperPlan[0].transition={clearanceMil:4,maxReturnMil:40,evidence:'synthetic return'};
    return [b,s];
  }
  const [b,s]=transition();
  good(copperReview(b,s));
  s.copperPlan[0].transition.maxReturnMil=15;
  reason(copperReview(b,s),'REFERENCE_SPLIT');
  reason(copperReview(...transition(cut(7.5,8.3,7.85,8.45))),'REFERENCE_SPLIT');
});

test('明示纯走线回流仍核对实际线段，不接受口头声明',()=>{
  const [b]=sample();b.Pad=[];b.Via=[];b.Line=[];b.layerList=[];
  const s={copperPlan:[],returnPath:{net:'GND',mode:'routed',evidence:'fixture'}};
  reason(copperReview(b,s),'PLAN_MISSING');
  b.Line.push({Net:'GND',Layer:1});
  good(copperReview(b,s));
});
