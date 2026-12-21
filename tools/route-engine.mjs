#!/usr/bin/env node
import {parseArgs} from 'node:util';
import {existsSync} from 'node:fs';
import {readFileSync,writeFileSync,outputPath} from '../lib/workspace.mjs';
import {runEngine,compact,protocol} from '../lib/router-engine.mjs';
import {cases} from '../lib/router-cases.mjs';
import {withLedger} from '../lib/pcb-strategy.mjs';

try{
  const {positionals:[mode,file],values:v}=parseArgs({allowPositionals:true,options:{
    stack:{type:'string'},input:{type:'string'},state:{type:'string'},out:{type:'string'},full:{type:'boolean'}}});
  const read=f=>JSON.parse(readFileSync(f,'utf8').replace(/^\uFEFF/,''));
  if(v.out&&existsSync(outputPath(v.out)))throw Error('输出已存在，请使用新的 --out');
  let result;
  if(mode==='cases')result={protocol,items:cases(file)};
  else if(mode==='history')result={protocol,items:read(v.state).decisions??[]};
  else{
    if(!file||!v.stack||!['analyze','solve','next'].includes(mode)||mode!=='analyze'&&!v.state)
      throw Error('route-engine.mjs analyze|solve|next board.json --stack stack.json [--input guide.json] [--state ledger.json] [--out result.json] [--full] | cases [code] | history --state ledger.json');
    if(v.state&&v.out&&outputPath(v.out)===outputPath(v.state))throw Error('报告路径与账本冲突');
    const req={mode,board:read(file),stack:read(v.stack),input:v.input?read(v.input):{}};
    result=mode!=='analyze'?withLedger(v.state,(_,state)=>runEngine({...req,state})):runEngine(req);
  }
  if(v.out)writeFileSync(v.out,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify(v.full||mode==='next'&&!v.out?result:compact(result)));
  if(['INCOMPLETE','BLOCKED','RECOVER'].includes(result.status))process.exitCode=2;
}catch(e){console.log(JSON.stringify({protocol,status:'ERROR',reason:e.message}));process.exitCode=1}
