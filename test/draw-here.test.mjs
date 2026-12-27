import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import {join,dirname,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {scopedInvoke,schematicPcbCode} from '../lib/live-scope.mjs';
function fixture(t){
 const dir=fs.mkdtempSync(resolve('.drawing-'));
 t.after(()=>{if(dirname(dir)===process.cwd()&&dir.startsWith(resolve('.drawing-')))fs.rmSync(dir,{recursive:true,force:true})});
 for(const f of ['lib/eda.mjs','lib/project-flow.mjs','lib/part-model.mjs','lib/pcb-sync.mjs','lib/stack-control.mjs','lib/stack-goal.mjs','lib/design-audit.mjs','lib/task.mjs','lib/workspace.mjs','lib/controlled.mjs','lib/pcb-readback.mjs','lib/pcb-checks.mjs','lib/pcb-physical.mjs','lib/pcb-layers.mjs','lib/live-scope.mjs','lib/local-mcp.mjs','lib/mcp-http.mjs','tools/workspace.mjs','tools/pcb-sync.mjs','tools/project-create.mjs','tools/sch-page.mjs','lib/pages.mjs','tools/github-files.json','docs/current-pcb-prompt.md','test/mock-editor.mjs']){
    fs.mkdirSync(dirname(join(dir,f)),{recursive:true});fs.copyFileSync(f,join(dir,f));
 }
 const run=(args,state='missing',kind='sheet',error=null,tool='workspace')=>{
   const p=spawnSync(process.execPath,['--import','./test/mock-editor.mjs','tools/'+tool+'.mjs',...args.split(' ')],
     {cwd:dir,encoding:'utf8',env:{...process.env,LCEDA_MCP_TOKEN:'mock',LCEDA_SESSION_ID:'test',STATE:state,KIND:kind}});
   if(error){assert.equal(p.status,2,p.stdout+p.stderr);assert.match(p.stderr,error);return}
   assert.equal(p.status,0,p.stdout+p.stderr);return JSON.parse(p.stdout);
 };
 return {dir,run};
}
const start='from-schematic --project sample --session test --create-if-missing';
test('从当前原理图直接创建一次并从网表接续到目标 PCB',t=>{
 const {dir,run}=fixture(t);
 const x=run('from-schematic --create-if-missing');
 assert.equal(x.pcb.created,true);
 assert.deepEqual(JSON.parse(fs.readFileSync(join(dir,x.out))),{'U2.A1':'DQ1'});

 assert.equal(run('status').scope.mode,'design');
 const next=run('use-pcb --session test','present','pcb');
 assert.equal(next.target.documentId,'pcb-id');
 assert.equal(next.target.board,'Main');
 assert.equal(run('use-pcb','present','pcb').directory,x.directory);
 run('use-pcb','present','other',/原理图所属/);
 assert.equal(run('status').scope.target.documentId,'pcb-id');
});
test('已有关联直接复用，无旧登记也能启动，重复命令不重复创建',t=>{
 const {run}=fixture(t);const first=run(start,'present');
 assert.equal(first.pcb.created,false);
 assert.equal(run(start,'present').directory,first.directory);
});
test('只获取网表时不创建，缺板时可继续执行',t=>{
 const {run}=fixture(t);const one=run('from-schematic --project sample');
 assert.equal(one.pcb.missing,true);assert.equal(run(start).directory,one.directory);
});
test('残留关联不会触发新建，工程树恢复后可以继续',t=>{
 const {run}=fixture(t);run(start,'stale','sheet',/目录不一致/);
 assert.equal(run(start,'present').pcb.created,false);
});
test('新板游离不重复创建，不自动改挂',t=>{
 const {run}=fixture(t);run(start,'floating','sheet',/不重复创建/);
 run(start,'missing','sheet',/本轮已尝试/);
});
test('主动指定的工程或文档与现场不同，不能建板',t=>{
 const {run}=fixture(t);
 run('from-schematic --project different --create-if-missing','missing','sheet',/不符/);
 run('from-schematic --document different','missing','sheet',/不符/);
 assert.equal(run('status').status,'UNBOUND');
 assert.throws(()=>scopedInvoke({code:schematicPcbCode,session:'test'},{mode:'design',target:{sessionId:'test',kind:'pcb'}}),/SCOPE-BLOCKED/);
});
test('普通设计无须事先初始化，可以直接绑定当前文档和导出网表',t=>{
 const {run}=fixture(t);
 const b=run('bind --kind schematic');
 assert.equal(b.status,'BOUND');
 assert.equal(run('netlist --document sheet-id --out pins.json').pins,1);
 assert.equal(run('bind --kind pcb','present','pcb').target.documentId,'pcb-id');
});
test('保留上次的同工程设计记录，恢复后仍能接续关联 PCB',t=>{
 const {run,dir}=fixture(t);
 const s=run('from-schematic','present');
 const record=run('status').scope;
 record.version=1;
 record.origin=null;
 record.source=null;
 delete record.target.board;
 delete record.target.schematicId;
 fs.writeFileSync(join(dir,'.eda-scope.local.json'),JSON.stringify(record));
 assert.equal(run('use-pcb','present','pcb').directory,s.directory);
 assert.equal(run('netlist --document sheet-id --out recovered.json','present','sheet').pins,1);
 assert.equal(run('status').scope.target.documentId,'pcb-id');
});
test('从原理图建板时保留源图，用户明确切回编辑后不残留只读状态',t=>{
 const {run}=fixture(t);
 run('from-schematic','present');
 assert.equal(run('status').scope.drawing.pcbId,'pcb-id');
 run('bind --kind schematic','present');
 assert.equal(run('status').scope.drawing,undefined);
});

test('真实命令跨进程执行到用户指定的停点，先看原理图时不发建板调用',t=>{
 const {run}=fixture(t);
 run('bind');
 run('task --until schematic --instruction review-schematic');
 run(start,'missing','sheet',/REVIEW_BOUNDARY/);
 assert.equal(run('status').scope.review.until,'schematic');
 run('task --until placement --instruction continue-layout');
 assert.equal(run(start).pcb.created,true);
 assert.equal(run('status').scope.review.until,'placement');
});

test('跨进程通过模拟 MCP 建工程和首页、批量分页，复用项目回执',t=>{
 const {run}=fixture(t);
 const create=()=>run('--name NewDesign --apply','start','sheet',null,'project-create');
 assert.equal(create().status,'CREATED');
 assert.equal(create().status,'REUSE');
 const result=run('batch --names P1,DDR --create','workflow','sheet',null,'sch-page');
 assert.deepEqual(result.results.map(r=>r.status),['REUSE','CREATED']);
});
test('单命令完成原理图到新 PCB，回读真实逐脚差异并保留验收点',t=>{
 const {run}=fixture(t);
 run('bind','workflow');run('task --until schematic --instruction review','workflow');
 const sync=error=>run('--from-schematic --create-if-missing --apply','workflow','sheet',error,'pcb-sync');
 sync(/REVIEW_BOUNDARY/);
 run('task --until routing --instruction continue','workflow');
 const r=sync(null);assert.equal(r.status,'SYNCED');assert.equal(r.post.pins,1);
 assert.equal(run('status').scope.drawing.sourcePage,'sheet-id');
});
