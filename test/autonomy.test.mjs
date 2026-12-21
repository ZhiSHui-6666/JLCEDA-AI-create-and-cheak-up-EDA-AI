import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {jointLayout,startSurvey,runBranch,probeLayout,nextJoint,compilePreview,routeEvidence,routeReadiness,recordVerifiedSave} from '../lib/pcb-session.mjs';
import {sample} from '../examples/pcb-assembly.mjs';
import {reviewQuality,bindEvidence} from '../lib/pcb-quality.mjs';
import {transfer} from '../lib/pcb-evidence.mjs';
import {shadow} from '../lib/pcb-joint.mjs';
const read=n=>JSON.parse(readFileSync(new URL('../examples/pcb-'+n+'.json',import.meta.url)));
function setup(){
  const b=read('joint'),s=read('joint-stack'),input=read('joint-input'),st={version:1,branches:{}};
  b.Line.push({id:'obstacle',Net:'foreign',Layer:1,StartX:150,EndX:150,StartY:46,EndY:60,LineWidth:5});
  return {s,b,input,st};
}
test('装配结果保留丝印待办，终检仍拦截，实际干涉仍挡住局部写入',()=>{
  const b=sample(false,{selfSilk:true}),s=read('stack');
  const r=reviewQuality(b,s,true);
  assert.equal(r.status,'OK');assert.equal(r.pending[0].code,'SILK_COLLISION');
  assert.equal(reviewQuality(b,s,false).status,'BLOCKED');
  assert.equal(reviewQuality(sample(true),s,true).status,'BLOCKED');
  const state={};
  assert.equal(startSurvey(state,b,s).assembly,'OK');
  assert.equal(state.survey.pending.length,1);
  const stale={...b,assembly:undefined,Line:[...b.Line,{id:'x',Net:'extra',Layer:1,StartX:0,StartY:10,EndX:10,EndY:10,LineWidth:4}]};
  assert.equal(startSurvey(state,stale,s).assembly,'INCOMPLETE');
});
test('仅特定模型配准缺测在明确授权后进入布线规划，实测链路不兑现全板验收',()=>{
  const b=sample(),s=read('stack');
  b.assembly.data.obj=sample(false,{misalign:true}).assembly.data.obj;
  b.assembly=bindEvidence(b,b.assembly.data);
  const q=reviewQuality(b,s,true);
  assert.equal(q.requests.length,1,JSON.stringify(q.missing));
  s.routePermits=[{...q.requests[0],source:'合成记录',userInstruction:'限本次配准'}];
  const survey=startSurvey({},b,s);
  assert.equal(survey.assembly,'OK',JSON.stringify(survey.qualityMissing));
  assert.ok(survey.pending.some(a=>a.code==='MODEL_ALIGNMENT'));
  assert.notEqual(reviewQuality(b,s,false).status,'OK');
});
test('时钟失败后自动换领线并继续后续组，只读结果不能单极落板',()=>{
  const {b,s,input,st}=setup(),r=jointLayout(st,b,s,input);
  assert.equal(r.status,'BLOCKED');assert.equal(r.attempts[0].retry,'CK_N');
  assert.ok(r.reports.some(a=>a.id==='A7'));assert.ok(r.reports.some(a=>a.id==='DQS0_P'));
  assert.equal(st.joint,undefined);assert.throws(()=>nextJoint(st,b,s));
  assert.equal(jointLayout(st,b,s,{...input,inspect:['A7']}).status,'INSPECT-ONLY');
  assert.throws(()=>nextJoint(st,b,s));assert.equal(routeReadiness(st,b,s).status,'INCOMPLETE');
});
test('已保护的不同区域可以单独推进，不能抢占未解决的关键组',()=>{
  const {b,s,input,st}=setup();
  for(const g of s.routingPlan.groups)g.box=[5,15,285,172];
  const group={id:'aux',nets:['AUX'],independent:true,box:[5,174,290,199],layers:[1],maxVias:0};
  s.routingPlan.groups.push(group);
  const p={...input,net:'AUX',start:[40,186,1],end:[120,186,1],width:5,clearance:4,layers:[1],bounds:group.box};
  for(const X of [40,120])b.Pad.push({...b.Pad[0],id:'aux'+X,X,Y:186,Net:'AUX'});
  b.rats.items.push({net:'AUX',start:{x:40,y:186},end:{x:120,y:186}});b.rats.total++;
  assert.equal(jointLayout(st,b,s,input).status,'BLOCKED');
  const q=probeLayout(st,b,s,p);
  assert.equal(q.status,'PROBE-ONLY');assert.equal(q.independent?.[0]?.net,'AUX',JSON.stringify(q));
  const survey=startSurvey(st,b,s);
  assert.equal(survey.routing,'INCOMPLETE');
  assert.throws(()=>runBranch(st,b,s,{...p,net:'CK_N'}));
  const preview=runBranch(st,b,s,p);
  assert.equal(compilePreview(st,b,s,preview).length,1);
  assert.match(routeEvidence(st,b,s,preview),/装配/);
  assert.throws(()=>runBranch(st,b,s,{...p,bounds:[0,0,300,200]}),/SCOPE/);
  const after=shadow(b,[preview]);
  recordVerifiedSave(st,b,s,preview,after);
  assert.equal(st.saved.independentNet,'AUX');
  group.box[1]=160;
  assert.equal(probeLayout(st,b,s,p).independent?.length??0,0);
});
test('大模型分块传输只导出一次，二进制一致，失败释放缓存',async()=>{
  const payload=Buffer.alloc(7100001,71);
  let count=0,lastKey;
  const file={size:payload.length,slice:(a,z)=>({size:payload.subarray(a,z).length,bytes:payload.subarray(a,z)})};
  const api={pcb_ManufactureData:{get3DFile(){count++;return file}}};
  class Reader{readAsDataURL(f){this.result='data:application/zip;base64,'+f.bytes.toString('base64');this.onload()}}
  const read=async(fn,v)=>{
    lastKey=v.key;
    const out=await Function('FileReader','eda','v','return ('+fn.toString()+')(eda,v)')(Reader,api,v);
    assert.ok(JSON.stringify(out).length<8388608);return out;
  };
  assert.equal(await transfer(read,'obj'),payload.toString('base64'));
  assert.equal(count,1);assert.equal(globalThis[lastKey],undefined);
  await assert.rejects(()=>transfer((fn,v)=>v.offset?Promise.reject(Error('断线')):read(fn,v),'obj'),/断线/);
  assert.equal(globalThis[lastKey],undefined);
});
