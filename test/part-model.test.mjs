import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectCatalog,lookupParts,modelRecovery,modelBinding,placedModels,screenParts,searchGroups} from '../lib/part-model.mjs';
import {checkParts} from '../tools/pcb-preflight.mjs';

const device={uuid:'a'.repeat(32),libraryUuid:'devices',footprintUuid:'b'.repeat(32),
  manufacturerId:'REG-X',supplierId:'C42',supplier:'LCSC'};
const model={uuid:'body',libraryUuid:'models',name:'QFN'};
const link={...device,model3D:model};
function mock(rows=[link],response=model){
  const requests=[];
  const eda={
    lib_Device:{search:(...a)=>{requests.push(a);return rows}},
    lib_3DModel:{get:(...a)=>{requests.push(a);return response}}
  };
  return {requests,exec:(code,t,args)=>Function('eda','__CLI__','return (async()=>{'+code+'})()')(eda,{args})};
}
test('立创库只凭封装、库编号或标题都不能证明绑定，冲突单列',async()=>{
  assert.equal(modelBinding({...device,model3DUuid:'legacy'}).uuid,'legacy');
  assert.equal(modelBinding({...device,otherProperty:{'3D Model':'legacy'}}).uuid,'legacy');
  const cli=mock();
  const r=await inspectCatalog([link,{...device,model3D:{libraryUuid:'models'},model3DName:'QFN'},
    {...link,model3DUuid:'other'},{...device,otherProperty:{'3D Model Title':'QFN'}}],cli);
  assert.deepEqual(r.map(x=>x.modelCheck.status),['RESOLVED','NO_BINDING','CONFLICT','NO_BINDING']);
  assert.equal(searchGroups(r).candidates.length,1);
  assert.equal(searchGroups(r).review.length,3);
  assert.deepEqual(cli.requests,[['body','models']]);
  assert.equal(r[0].modelCheck.geometry,'UNTESTED');
  assert.equal(searchGroups(await inspectCatalog([link])).candidates.length,0);
});
test('按库和精确料号查一次，共用模型去重，不借用相近型号',async()=>{
  const second={...link,supplierId:'C420',uuid:'another',manufacturerId:'REG-Y'};
  const cli=mock([second,link]);
  const catalog=await lookupParts(cli,{U1:device,U2:{...device,supplierId:'c42'},U3:second});
  assert.deepEqual(cli.requests,[['C42','devices'],['C420','devices'],['body','models']]);
  assert.equal(catalog.length,2);
  const result=screenParts({U1:device,U3:second},catalog);
  assert.equal(result.summary.resolved,2);
  assert.equal(checkParts(result.checked).samples.length,2);
  assert.equal(screenParts({U1:{...device,manufacturerId:'REG-Y'}},catalog).review[0].status,'CONFLICT');
  assert.equal(screenParts({U1:device},await inspectCatalog([second],cli)).review[0].status,'UNKNOWN');
});
test('模型接口超时、编号不一致、空响应都不进入默认候选',async()=>{
  for(const [cli,why] of [[mock([],null),'LOOKUP_PENDING'],[mock([],{...model,uuid:'wrong'}),'CONFLICT'],
    [{exec:async()=>{throw Error('REQUEST_TIMEOUT')}},'LOOKUP_PENDING']]){
    const r=await inspectCatalog([link],cli);
    assert.equal(searchGroups(r).review[0].modelCheck.status,why);
  }
});
test('复核回执绑定器件、封装与完整型号，重查失败不沿用旧结论',async()=>{
  const list=await inspectCatalog([link],mock());
  const {checked}=screenParts({U1:device},await inspectCatalog(list));
  assert.equal(screenParts(checked).summary.resolved,1);
  const lookup=screenParts(checked,[],{refresh:true});
  assert.equal(lookup.summary.resolved,0);
  assert.equal(lookup.summary.reselect,0);
  assert.equal(lookup.review[0].state,'RECHECK');
  for(const field of ['supplierId','manufacturerId','uuid','libraryUuid','footprintUuid']){
    const altered={...checked.U1,[field]:field==='supplierId'?'C43':'other'};
    assert.equal(screenParts({U1:altered}).summary.resolved,0);
    assert.equal(screenParts({U1:altered},list).summary.resolved,0);
  }
  assert.equal(screenParts(checked,await inspectCatalog([device])).review[0].status,'NO_BINDING');
});
test('工程库重映射只要求首件复核，未证实同源的普通换料不能继承',async()=>{
  const p={...device,uuid:'1'.repeat(16),footprintUuid:'2'.repeat(16)};
  const rows=await inspectCatalog([link],mock());
  assert.equal(screenParts({U7:p},rows).remapped[0].state,'VERIFY_IMPORT');
  assert.equal(screenParts({U7:{...p,uuid:'d'.repeat(32)}},rows).review[0].status,'CONFLICT');
  assert.equal(screenParts({U7:{...p,sourceDevice:{...device,evidence:'first sample'}}},rows).summary.resolved,1);
  assert.equal(screenParts({U7:p},await inspectCatalog([device])).review[0].status,'NO_BINDING');
});
test('指定或唯一料有依据才保留，资料缺项不放行实际装配，自制件沿用原流程',async()=>{
  const rows=await inspectCatalog([device]);
  const modelPolicy={mode:'specified',source:'BOM',reason:'指定物料'};
  const r=screenParts({U1:device,U2:{...device,modelPolicy},U3:{...device,modelPolicy:{mode:'unique'}},
    X1:{...device,supplierId:null,reason:'自制'}},rows);
  assert.deepEqual(r.review.map(x=>x.ref),['U1','U3']);
  assert.deepEqual(r.pending.map(x=>x.ref),['U2']);
  assert.equal(r.summary.resolved,0);
  assert.equal(r.summary.geometry,'UNTESTED');
  assert.equal(screenParts({U1:{...device,modelPolicy,footprintUuid:'different'}},rows).review[0].status,'CONFLICT');
});
test('落板后区分只有库号、回读失败、绑定变化，旧快照继续依赖装配导出',async()=>{
  const {checked}=screenParts({U1:device},await inspectCatalog([link],mock()));
  const state=Model3D=>placedModels([{Designator:'U1',Model3D}],checked)[0]?.status;
  assert.equal(state({libraryUuid:'models'}),'PLACED_NO_MODEL');
  assert.equal(state({lookupFailed:true}),'PLACED_LOOKUP_PENDING');
  assert.equal(state({...model,libraryUuid:'other'}),'PLACED_MODEL_CHANGED');
  assert.equal(state(model),undefined);
  assert.deepEqual(placedModels([{Designator:'U1'}],checked),[]);
});

test('自主复查同型号，去重并跳过已失败候选，只返回下一首件，不写入',async()=>{
  const rejected={...link,uuid:'bad',supplierId:'C43'};
  const next={...link,uuid:'ok',supplierId:'C44'};
  const other={...link,uuid:'variant',supplierId:'C41',manufacturerId:'REG-Y'};
  const cli=mock([device,other,rejected,next]);
  const part={...device,modelHistory:[{supplierId:'C43',reason:'开窗不符合'}]};
  const s=screenParts({U1:part,U2:part},await inspectCatalog([device]));
  const plan=await modelRecovery(s,[],cli);
  assert.equal(plan.length,2);
  assert.deepEqual(cli.requests,[['REG-X','devices'],['body','models']]);
  for(const a of plan){
    assert.equal(a.action,'VERIFY_SAMPLE');
    assert.equal(a.ask,false);
    assert.equal(a.write,false);
    assert.equal(a.sample.supplierId,'C44');
    assert.equal(a.count,2);
  }
  assert.equal(s.checked.U1.supplierId,'C42');
});
test('指定、锁定、只读料不自动换件。没有候选先补模型，查询故障不提问',async()=>{
  const s=screenParts({U1:{...device,locked:true},U2:device,U3:{...device,fixedPart:true},
    U4:{...device,sourceReadOnly:true}},await inspectCatalog([device]));
  const plan=await modelRecovery(s,[],mock([device]));
  assert.equal(plan.find(x=>x.ref==='U2').action,'REPAIR_BINDING');
  assert.equal(plan.filter(x=>x.action==='KEEP_AND_VERIFY').length,3);
  assert.ok(plan.every(x=>x.ask===false&&x.continueIndependent&&!x.sample));
  const fail=await modelRecovery(s,[],{exec:async()=>{throw Error('REQUEST_TIMEOUT')}});
  assert.equal(fail.find(x=>x.ref==='U2').action,'LOOKUP_PENDING');
});
test('离线只查同一型号或同一轮关键词，不借用其他封装组的无关记录',async()=>{
  const rows=await inspectCatalog([{...device,modelKeyword:'REG'},{...link,uuid:'n',manufacturerId:'REG-Y',supplierId:'C45',modelKeyword:'REG'},
    {...link,uuid:'other',manufacturerId:'MCU',supplierId:'C11',modelKeyword:'MCU'}],mock());
  const [p]=await modelRecovery(screenParts({U1:device},rows),rows);
  assert.equal(p.count,1);
  assert.equal(p.sample.supplierId,'C45');
  assert.equal(p.sample.samePart,false);
  assert.equal(p.write,false);
});
