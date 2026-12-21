import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {writeFileSync} from 'node:fs';
import {bindEvidence} from '../lib/pcb-quality.mjs';
import {runMain} from '../lib/eda.mjs';

export function sample(faults=false,{selfSilk=false,pasteHole=false,misalign=false}={}){
  const src=fileURLToPath(new URL('./pcb-assembly.py',import.meta.url));
  const p=spawnSync(process.env.CLI_EDA_PYTHON||'python',
    ['-I','-B','-X','utf8',src,...(misalign?['--misalign']:[]),...(faults?['--faults']:[]),...(selfSilk?['--self-silk']:[]),
      ...(pasteHole?['--paste-hole']:[])],{encoding:'utf8',windowsHide:true});
  if(p.status!==0)throw Error(p.error?.message??p.stderr);
  const {board,data}=JSON.parse(p.stdout);
  board.assembly=bindEvidence(board,data);
  return board;
}
runMain(import.meta.url,async()=>{
  const [file,flag,...extra]=process.argv.slice(2);
  if(!file?.endsWith('.json')||flag&&flag!=='--faults'||extra.length)
    throw Error('用法 node examples/pcb-assembly.mjs 新快照.json [--faults]');
  writeFileSync(file,JSON.stringify(sample(!!flag))+'\n',{flag:'wx'});
  console.log('仅合成演示 '+file);
  return 0;
});
