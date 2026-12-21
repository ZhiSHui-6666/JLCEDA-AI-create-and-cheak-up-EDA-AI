import test from 'node:test';
import assert from 'node:assert/strict';
import {policy,decide,classifyQuality} from '../lib/policy.mjs';
import {validate,changes} from '../tools/policy.mjs';

test('规则不重复，阶段、恢复路径和例外都受审查',()=>{
  assert.deepEqual(validate(policy),[]);
  for(const mutate of [p=>p.rules.push({...p.rules[0]}),p=>p.recovery.model=[],
    p=>p.priorities.P2.push('routing'),p=>p.rules[0].requires=['routing'],
    p=>p.exceptions.SHORT=p.exceptions.MODEL_ALIGNMENT,p=>p.rules[0].priority='P3']){
    const p=structuredClone(policy);mutate(p);assert.ok(validate(p).length);
  }
  assert.equal(changes({directives:{}},{directives:{x:{count:1,hash:'added'}}}).length,1);
});
test('局部异常不冻结独立工作，未知问题不静默通过',()=>{
  for(const id of ['SHORT','BOARD_EDGE','VIA_INSIDE','BODY_CLASH','IDENTITY','UNKNOWN_CODE']){
    assert.ok(decide(id).block);assert.ok(decide(id).continueIndependent);
    assert.ok(decide(id).next.length);
  }
  assert.equal(decide('SILK_OPENING').block,false);
  assert.equal(decide('SILK_OPENING','release').block,true);
  assert.equal(decide('ALIGNMENT','release').block,false);
  assert.equal(decide('TOOL_TIMEOUT').scope,'operation');
});
test('测试授权限定目标、配准错误、会话、几何与使用阶段',()=>{
  const b={target:{projectId:'demo',documentId:'pcb'},sessionId:'test',assembly:{data:{obj:'demo'}},Component:[{X:1}]};
  const r={missing:['模型 ValueError 模型和位号无法唯一配准，检查原点、器件顺序和模型缺失'],issues:[{code:'SILK_OPENING'}]};
  const apply=(s,b1=b,partial=true,findings=r)=>classifyQuality(findings,b1,s,partial);
  const requested=apply({}).requests[0];
  assert.equal(apply({approved:true}).status,'INCOMPLETE');
  const grant={...requested,userInstruction:'仅此测试板暂记配准缺测',source:'测试对话 5'};
  const s={routePermits:[grant]};
  assert.equal(apply(s).status,'OK');assert.equal(apply(s).pending.length,2);
  for(const change of [{stage:'release'},{sessionId:'other'},{documentId:'next'},{revoked:true},{source:''}])
    assert.equal(apply({routePermits:[{...grant,...change}]}).status,'INCOMPLETE');
  assert.equal(apply(s,{...b,Component:[{X:2}]}).status,'INCOMPLETE');
  assert.equal(apply(s,b,false).status,'BLOCKED');
  assert.equal(apply(s,b,true,{...r,missing:[...r.missing,'阻焊缺测']}).status,'INCOMPLETE');
  for(const code of ['SHORT','BODY_CLASH','VIA_INSIDE','UNCLASSIFIED'])
    assert.equal(apply(s,b,true,{...r,issues:[{code}]}).status,'BLOCKED');
});
