import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {runEngine,compact} from '../lib/router-engine.mjs';
import {library,openSpecialists,domains,modules,cautions,advise} from '../lib/router-library.mjs';

const doc=f=>readFileSync(new URL('../'+f,import.meta.url));
const sample=k=>JSON.parse(doc('examples/pcb-joint'+k+'.json'));
function fixture(){
  const board=sample(''),stack=sample('-stack');
  stack.physicalSpec.viaTechnology='through';
  return {board,stack,input:{library:{module:'camera'}}};
}
const match=(domain,module,layers,tech)=>library({domain,module,layers,tech,limit:10}).hits[domain].items;
const keys=(a,s)=>assert.deepEqual(Object.keys(a).sort(),s.split(' ').sort());

test('八库公开结构严格限定为模块代号、统计与受控枚举，引用可解析',()=>{
  const {data,missing}=openSpecialists();
  assert.deepEqual(missing,[]);
  const win=openSpecialists(k=>doc('.dsh/knowledge/specialists/'+k+'.json').toString('utf8').replace(/\r?\n/g,'\r\n'));
  assert.deepEqual(win.missing,[]);
  assert.equal(Object.keys(data).length,8);
  assert.equal(Object.keys(modules).length,30);
  const expected={schematic:71,placement:79,bga:9,layers:45,bus:35,copper:74,process:72,repair:25};
  const fields={
    schematic:'pages symbols wires distribution',placement:'parts distribution capacitors nearIC ics',
    bga:'packages balls shortDirect ground supply',layers:'profile',
    bus:'sharedCA tracedCA pairs sameLayers dq tracedDQ oneLoad multiLoad',
    copper:'ground supply reference switch other',process:'through blind micro',repair:'flags comparisons'
  };
  const basis=new Map(data.placement.map(r=>[r.id,r]));
  assert.equal(basis.size,79);
  assert.equal(data.placement.filter(r=>r.grade==='Q1').length,75);
  for(const key of Object.keys(domains)){
    const rows=data[key];
    keys(JSON.parse(doc('.dsh/knowledge/specialists/'+key+'.json')),'schema domain cases');
    assert.equal(rows.length,expected[key]);
    assert.equal(new Set(rows.map(r=>r.id)).size,rows.length);
    for(const row of rows){
      keys(row,'id module layers tech grade stats');
      const {id,module,layers,tech,grade,stats}=row;
      assert(Object.hasOwn(modules,module)&&['through','hdi','unknown'].includes(tech));
      assert([2,4,6,8,10,12].includes(layers));
      assert(id.startsWith(module+'-'+layers+'-')&&/^[0-9]{2}$/.test(id.slice((module+'-'+layers+'-').length)));
      const ref=basis.get(id);
      for(const k of ['module','grade','tech','layers'])assert.equal(row[k],ref[k]);
      assert(['Q0','Q1'].includes(grade));
      keys(stats,fields[key]);
      if(key==='repair'){
        for(const f of stats.flags)assert(Object.hasOwn(cautions,f));
        for(const c of stats.comparisons){
          keys(c,'reference stablePct changed all');
          assert.equal(basis.get(c.reference).module,module);
          assert([c.stablePct,c.changed,c.all].every(Number.isInteger));
          assert(c.stablePct>=92&&c.changed>0&&c.changed<=c.all*.2);
        }
        continue;
      }
      assert(Object.values(stats).flat(3).every(x=>Number.isSafeInteger(x)&&x>=0));
      if(stats.distribution)assert.equal(stats.distribution.length,9);
      if(['schematic','placement'].includes(key))continue;
      assert.equal(grade,'Q1');
      if(key==='layers')assert(stats.profile.length===layers&&stats.profile.every(x=>x.length===3&&x.every(v=>v<=100)));
      if(key==='bga')assert(stats.shortDirect>0&&stats.shortDirect<=stats.balls);
      if(key==='bus')assert(stats.tracedDQ<=stats.dq&&stats.tracedCA<=stats.sharedCA&&stats.sameLayers<=stats.pairs);
      if(key==='process')assert.equal(tech==='hdi',stats.blind+stats.micro>0);
    }
  }
});
test('双片 DDR3 与共享数据负载按实际连接分开，特殊孔型不能进入通孔结果',()=>{
  const six=match('bus','ddr3-dual',6,'through')[0].stats;
  assert.deepEqual([six.dq,six.tracedDQ,six.oneLoad,six.sharedCA,six.tracedCA],[32,32,32,20,20]);
  const shared=match('bus','ddr3-shared',6,'through')[0].stats;
  assert.deepEqual([shared.dq,shared.multiLoad,shared.tracedDQ],[32,32,4]);
  assert.equal(match('layers','ddr3-shared',6,'through').length,0);
  assert.equal(match('process','lpddr',10,'hdi')[0].stats.micro,308);
  assert.equal(match('process','rdimm-test',12,'hdi')[0].stats.blind,289);
  assert.equal(match('bga','lpddr',10,'through').length,0);
  assert.equal(match('bga','ddr3-dual',6,'hdi').length,0);
  assert.equal(match('placement','instrument-adc',2,'through').length,1);
  assert.equal(match('repair','camera',4,'through').flatMap(x=>x.stats.comparisons).length,3);
  assert.equal(library({domain:'layers',grade:'Q2'}).hits.layers.count,0);
});
test('分层建议按真实物理顺序映射，仅作用于允许信号层的邻居顺序',()=>{
  const f=fixture(),r=runEngine(f);
  assert.equal(r.library.status,'ORDER_HINT');
  assert.deepEqual(r.library.directions,{1:'y',2:'y'});
  assert(r.channels.guidedExpansions>0);
  assert.equal(compact(r).library.choices.layers,'camera-4-01');
  assert.deepEqual(runEngine(f),r);
  const alt=runEngine({...f,input:{library:false}});
  assert.equal(alt.channels.guidedExpansions,0);
  assert.deepEqual(r.issues,alt.issues);
  assert.equal(r.board,alt.board);
  assert.equal(r.channels.unplanned,alt.channels.unplanned);
  f.stack.physicalSpec.order.reverse();
  assert.deepEqual(advise(f.board,f.stack,[1,2],f.input.library).directions,{});
});
test('缺工艺、冲突、工艺不符和无命中均可继续原有离线规划',()=>{
  const f=fixture();
  f.stack.routingPlan.via.kind='hdi';
  assert.equal(runEngine(f).library.status,'TECH_UNCONFIRMED');
  delete f.stack.physicalSpec.viaTechnology;
  assert.equal(runEngine(f).library.status,'NO_MATCH');
  delete f.stack.routingPlan.via.kind;
  const r=runEngine(f);
  assert.equal(r.status,'PLAN-ONLY');
  assert(!r.library.choices.layers);
  assert(r.library.choices.placement);
  assert.equal(runEngine({...f,input:{library:{module:'bogus'}}}).library.status,'NO_MODULE');
  const a=fixture();a.input.library.grade='Q4';
  assert.equal(runEngine(a).library.status,'NO_MATCH');
});
test('单库损坏单独降级，原始字符串不能变成路径或规则',()=>{
  const db=openSpecialists(k=>k==='layers'?Buffer.from('{}'):doc('.dsh/knowledge/specialists/'+k+'.json'));
  const f=fixture(),r=advise(f.board,f.stack,[1,16,2],f.input.library,db);
  assert.deepEqual(r.missing,['layers']);
  assert.deepEqual(r.directions,{});
  assert(r.choices.placement&&!r.choices.layers);
  assert.throws(()=>library({domain:'../test'}),/LIBRARY_FILTER/);
  assert.throws(()=>library({limit:11}),/LIBRARY_FILTER/);
  assert.throws(()=>library({module:'constructor'}),/LIBRARY_FILTER/);
});
test('知识查询和引擎 CLI 共用数据，既有联合布线可带建议完成',()=>{
  const query=(tool,op)=>JSON.parse(execFileSync(process.execPath,['tools/'+tool+'.mjs',op,'bus','--module','ddr3-dual','--layers','6','--tech','through'],{encoding:'utf8'}));
  const cli=query('route-engine','library');
  assert.deepEqual(cli.hits,query('knowledge','specialists').hits);
  assert.equal(cli.hits.bus.items[0].stats.dq,32);
  const f=fixture();
  f.input.joint=sample('-input');
  const result=runEngine({...f,mode:'solve'});
  assert(result.channels.guidedExpansions>0);
  assert.equal(result.status,'READY-FOR-REVIEW');
  assert.equal(result.joint.completed,3); // Groups, including a multi-load trunk.
  assert.equal(result.joint.count,8); // Branches.
  assert.deepEqual(result.joint.reports.map(t=>t.type),['pair','trunk','pair']);
});
