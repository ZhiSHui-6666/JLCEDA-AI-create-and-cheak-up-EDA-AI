import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {jointLayout} from '../lib/pcb-session.mjs';
import {searchStats} from '../lib/pcb-strategy.mjs';
import {summarize,compareRuns} from '../tools/metrics.mjs';
const read=n=>JSON.parse(readFileSync(new URL('../examples/pcb-'+n+'.json',import.meta.url)));
test('固定工作量基准，重复验证零新增搜索，展开量有上限',()=>{
  const b=read('joint'),s=read('joint-stack'),p=read('joint-input'),st={version:1,branches:{}};
  assert.equal(jointLayout(st,b,s,p).count,8);
  const ref=searchStats(st);
  assert.equal(ref.searches,8);
  assert.ok(ref.expanded>0&&ref.expanded<=300,'合成直通样例搜索开销异常 '+ref.expanded);
  for(let i=0;i<3;i++)assert.equal(jointLayout(st,b,s,p).count,8);
  const latest=searchStats(st);
  assert.equal(latest.expanded,ref.expanded);
  assert.equal(latest.searches,8);assert.equal(latest.reused,24);
});
test('相同任务与完成度比较，少做、缺失或质量倒退都不报节省',()=>{
  const a={caseId:'fixture',milestone:'finish',quality:90,rats:0,initialRats:80,activeMs:12000,outputTokens:100};
  const b={...a,activeMs:6000,outputTokens:80};
  assert.deepEqual(compareRuns(a,b).savings,{activeMs:.5,outputTokens:.2});
  for(const diff of [{rats:3},{milestone:'placement'},{caseId:'other'},{quality:70},{incomplete:true}])
    assert.equal(compareRuns(a,{...b,...diff}).savings.activeMs,null);
});
test('会话按轮累计，缓存与输出分列，漏记时给出已记录量',()=>{
  const line=(type,time,data={})=>JSON.stringify({type,time,data});
  const r=summarize([line('turn/start',1),line('assistant/message',21,{usage:{outputTokens:7,inputTokens:2,cacheReadTokens:17}}),
    line('turn/end',31),line('turn/start',1000),line('assistant/message',1020),line('turn/end',1030)]);
  assert.equal(r.activeMs,60);assert.equal(r.outputTokens,null);
  assert.equal(r.recorded.outputTokens,7);assert.equal(r.incomplete,true);
});
