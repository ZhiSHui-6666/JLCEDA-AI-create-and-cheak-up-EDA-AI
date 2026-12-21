// Resolve once per lookup and never mix document IDs between collections.
import {existsSync} from 'node:fs';
import {inputPath} from '../lib/workspace.mjs';

export function selectLibrary({demo=false,public:shared=false}={}){
  if(demo&&shared)throw Error('--public 和 --demo 不能同时使用');
  function dataset(key,title){
    return {folder:new URL('../.dsh/knowledge/'+key+'/',import.meta.url),
      dataset:title,synthetic:key==='demo',published:key==='public'};
  }
  const examples=dataset('demo','公开合成示例');
  if(demo)return examples;
  const local=dataset('local','本机模块库');
  const available=db=>existsSync(inputPath(new URL('index.json',db.folder)));
  if(!shared&&available(local))return local;
  const open=dataset('public','公开脱敏模块库');
  if(available(open))return open;
  if(shared)throw Error('请安装含公开脱敏模块库的发布包');
  return examples;
}
