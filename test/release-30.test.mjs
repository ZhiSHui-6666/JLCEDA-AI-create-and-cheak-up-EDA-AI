import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {jointLayout,nextJoint,runBranch,startSurvey,routeReadiness,compilePreview,recordVerifiedSave,routingKey} from '../lib/pcb-session.mjs';
import {byteChecks,pairGeometry,shadow} from '../lib/pcb-joint.mjs';
import {allocation} from '../lib/pcb-priority.mjs';
import {survey,searchStats} from '../lib/pcb-strategy.mjs';
import {fanout} from '../lib/pcb-routing-plan.mjs';
import {residual} from '../tools/pcb-work.mjs';
import {applyBranch} from '../tools/pcb-commit.mjs';
import {copperCode} from '../lib/controlled.mjs';
import {checkRoutingCall} from '../lib/mcp-http.mjs';

const read=n=>JSON.parse(readFileSync(new URL('../examples/pcb-'+n+'.json',import.meta.url)));
const setup=()=>[read('joint'),read('joint-stack'),read('joint-input'),{version:1,branches:{}}];
test('先时钟，再多端地址，再选通对，八个支路共用虚拟板，原板不变',()=>{
  const [b,s,p,st]=setup(),before=JSON.stringify(b);
  assert.deepEqual(survey(b,s).joint.map(x=>x.id),['CK_P','A7','DQS0_P']);
  assert.equal(routeReadiness(st,b,s).status,'INCOMPLETE');
  const j=jointLayout(st,b,s,p);
  assert.equal(j.status,'JOINT-ONLY');assert.equal(j.readiness,'OK');
  assert.equal(j.count,8);assert.equal(JSON.stringify(b),before);
  assert.deepEqual(j.reports.map(v=>v.loads.length),[2,2,1]);
  assert.equal(j.reports[1].loads[1].lengthsMm[0],220*.0254);
  assert.throws(()=>nextJoint(st,b,s),/survey/);
  startSurvey(st,b,s);
  const next=nextJoint(st,b,s);
  assert.equal(next.net,'CK_P');
  assert.throws(()=>runBranch(st,b,s,{net:'A7'}),/JOINT_REQUIRED/);
  assert.throws(()=>compilePreview(st,b,s,{...next,receipt:{...next.receipt,index:1}}),/JOINT_ORDER/);
  assert.equal(jointLayout(st,b,s,p).status,'JOINT-ONLY');
  assert.equal(searchStats(st).searches,8);assert.equal(searchStats(st).reused,8);
  assert.equal(nextJoint(st,b,s).net,'CK_P');
  b.Pad[0].X++;
  assert.throws(()=>nextJoint(st,b,s),/STALE/);
});
test('逐支路验证后才能推进，直到全部接收端消除飞线',()=>{
  let [b,s,p,st]=setup();
  jointLayout(st,b,s,p);
  for(let k=0;k<8;k++){
    assert.equal(startSurvey(st,b,s).routing,'OK');
    const q=nextJoint(st,b,s),after=shadow(b,[q]);
    assert.equal(q.receipt.index,k);
    assert.equal(compilePreview(st,b,s,q).length,1);
    after.rats=structuredClone(b.rats);
    after.rats.items.splice(after.rats.items.findIndex(a=>a.net===q.net),1);after.rats.total--;
    recordVerifiedSave(st,b,s,q,after);
    assert.throws(()=>nextJoint(st,after,s),k<7?/survey/:/JOINT_STALE/);
    b=after;
  }
  assert.equal(st.joint.cursor,8);
  assert.equal(residual(b,s,st).measuredNets,0);
  assert.throws(()=>nextJoint(st,b,s),/STALE/);
});
test('分层错配、线间距、接收端长度上限和缺失端接均阻断',()=>{
  const [b,s,p,st]=setup(),spec=s.highSpeed.pairs[0];
  const leg=(y,id=1,end=80)=>({width:5,points:[[20,y,id],[end,y,id]]});
  assert.ok(pairGeometry(leg(10),leg(30,16),spec).issues.join().includes('PAIR_LAYER'));
  assert.ok(pairGeometry(leg(10),leg(19),spec).issues.join().includes('PAIR_GAP'));
  assert.match(pairGeometry(leg(10),leg(30,1,90),spec).issues.join(),/PAIR_SKEW/);
  s.routingPlan.trunks[0].maxPathMm=3;
  assert.match(jointLayout(st,b,s,p).blocked,/TRUNK_LENGTH/);
  assert.equal(st.joint,undefined);
  spec.targets.pop();
  assert.match(jointLayout(st,b,s,p).issues.join(),/JOINT_PIN/);
  s.routingPlan.trunks=[];
  assert.match(routeReadiness(null,b,s).missing.join(),/TRUNK_REQUIRED/);
});
test('一侧受阻不能签发另一侧凭据，无效过孔接入不作为负载路径',()=>{
  const [b,s,p,st]=setup();
  b.Line.push({id:'block',Net:'foreign',Layer:1,StartX:150,EndX:150,StartY:46,EndY:60,LineWidth:5});
  const jr=jointLayout(st,b,s,p);
  assert.equal(jr.status,'BLOCKED');assert.equal(st.joint,undefined);
  assert.equal(startSurvey(st,b,s).routing,'INCOMPLETE');
  assert.throws(()=>nextJoint(st,b,s));
  b.Line=[];b.Via.push({X:20,Y:80,Net:'CK_P',Diameter:16,HoleDiameter:8});
  p.access={'U1.1':[20,80,1]};
  assert.match(jointLayout(st,b,s,p).reason,/ACCESS/);
});
test('球阵外圈可直出时不用孔，已有线端不重复规划',()=>{
  const b=read('bga'),s=read('bga-stack');
  const side=b.Pad.find(a=>a.X===134&&a.Y===60);
  b.Pad.find(a=>a.X===102&&a.Y===60).Net='';
  side.Net='DATA';b.rats.items[0].start.x=134;
  const r=fanout(b,s,[1,16,2]);
  assert.equal(r.exits[0].kind,'edge');assert.equal(r.devices[0].drill,0);
  assert.ok(r.exits[0].to[0]>134);
  b.Line.push({StartX:134,StartY:60,EndX:160,EndY:60,Layer:1,Net:'DATA',LineWidth:5});
  assert.equal(fanout(b,s,[1,16,2]).exits.length,0);
});
test('大板按工作量扩容，冻结阶段总量，显式预算优先并为其他组保留资源',()=>{
  const [b,s,p,st]=setup(),used={searches:0,expanded:0,searchMs:0};
  b.rats.items.push(...Array(200).fill(b.rats.items[0]));
  allocation(b,s,'branch',used,'A7');
  assert.ok(used.cap.maxStates>2000000);const amount=used.cap.maxStates;
  b.rats.items.length=8;allocation(b,s,'branch',used,'CK_P');
  assert.equal(used.cap.maxStates,amount);
  s.routingPlan.budgets={probe:{maxStates:10,maxSearches:1,maxMs:2000}};
  assert.equal(jointLayout(st,b,s,p).status,'BLOCKED');
  assert.ok(st.stages.probe.expanded<=10&&st.stages.probe.searches<=1);
  assert.ok(st.stages.probe.available.reservedFor>=1);
});
test('显示状态不影响板身份，禁用层、铜图元和规则变化依旧失效',()=>{
  const [b,s]=setup(),key=routingKey(b,s);
  b.layerList[0].layerStatus=2;assert.equal(routingKey(b,s),key);
  b.layerList[0].layerStatus=0;assert.notEqual(routingKey(b,s),key);
  b.layerList[0].layerStatus=1;b.rules.extra=true;assert.notEqual(routingKey(b,s),key);
  delete b.rules.extra;b.Pad[0].Net='x';assert.notEqual(routingKey(b,s),key);
});
test('异常写入后拒绝旧快照，报告只采集当下实际飞线',()=>{
  const [b,s,,st]=setup();st.failure={at:1000,net:'CK_P'};
  assert.throws(()=>startSurvey(st,b,s),/RECOVER/);
  b.captured=new Date(2000).toISOString();startSurvey(st,b,s);
  assert.equal(st.failure,undefined);
  assert.equal(residual(b,s,st).pending.find(t=>t.net==='A7').rats,2);
  b.rats.items=b.rats.items.filter(t=>t.net!=='A7');
  assert.equal(residual(b,s).status,'INCOMPLETE');b.rats.total-=2;
  assert.ok(!residual(b,s).pending.some(t=>t.net==='A7'));
});

test('受控合并调用在编辑器内写入和回读，继续逐批检查，保存后另取完整快照',async()=>{
  const [b,s]=setup();b.sessionId='session';
  const board=structuredClone(b),target=b.target,groups=[];
  let reads=0,saves=0,changes=0;
  const wrap=obj=>new Proxy({},{get:(_,k)=>k==="then"?undefined:()=>k==='getState_PrimitiveId'?obj.id:obj[k.slice(9)]});
  const eda={dmt_SelectControl:{getCurrentDocumentInfo:()=>({uuid:target.documentId})},
    dmt_Project:{getCurrentProjectInfo:()=>({uuid:target.projectId})},
    pcb_Layer:{getTheNumberOfCopperLayers:()=>4,getAllLayers:()=>b.layerList,getStackup:()=>b.stack},
    pcb_Drc:{getCurrentRuleConfiguration:()=>b.rules,checkDetailed:()=>b.drc},
    pcb_Document:{getRatlines:()=>({...b.rats,items:b.rats.items.map((r,i)=>({...r,primitiveId:'r'+i}))})}};
  for(const k of ['Pad','Component','Polyline','Line','Via','Fill','Arc','Pour','Poured'])
    eda['pcb_Primitive'+k]={getAll:()=>board[k].map(wrap)};
  eda.pcb_PrimitiveLine.create=(Net,Layer,StartX,StartY,EndX,EndY,LineWidth)=>{
    const obj={id:'line'+(++changes),Net,Layer,StartX,StartY,EndX,EndY,LineWidth};
    board.Line.push(obj);return wrap(obj);
  };
  const cli={inlineReadback:true,session:{sessionId:'session'},requireDocument:async()=>target,
    exec:async(code,t,args)=>{
      checkRoutingCall(code);
      if(code===copperCode){
        groups.push(args.items.length);
        return new Function('eda','__CLI__','return (async()=>{'+code+'})()')(eda,{args});
      }
      if(code.includes('pcb_Document.save')){saves++;return true}
      reads++;return structuredClone(board);
    }};
  const items=Array.from({length:7},(_,i)=>({kind:'line',layer:1,x:i*10,y:32,u:(i+1)*10,v:32,width:5}));
  const w=await applyBranch(cli,b,s,{net:'CK_P'},items);
  assert.deepEqual(groups,[1,5,1]);assert.equal(reads,2);assert.equal(saves,1);
  assert.equal(w.timing.batches,3);assert.equal(w.after.Line.length,7);
  assert.ok(w.timing.deltaBatches>=1,JSON.stringify(w.timing));
  eda.pcb_Drc.checkDetailed=()=>({...b.drc,failedItems:1});
  await assert.rejects(applyBranch(cli,w.after,s,{net:'CK_N'},items),/DRC/);
  assert.equal(saves,1);assert.equal(changes,8);
});

test('已接通的两个字节组成员超差，未连接部分不掩盖失败',()=>{
  const [b,s,p,st]=setup();
  jointLayout(st,b,s,p);
  const view=shadow(b,st.joint.parts);
  s.highSpeed.groups=[{name:'byte',maxSpreadMm:1,members:[['DQS0_P','U1.4','U2.4'],['A7','U1.3','U3.3']]}];
  assert.match(byteChecks(view,s,'DQS0_P').issues.join(),/BYTE_SPREAD/);
  assert.deepEqual(byteChecks(b,s,'DQS0_P').groups,[]);
});
