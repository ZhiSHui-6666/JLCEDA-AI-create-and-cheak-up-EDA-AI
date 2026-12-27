import {connect,runMain} from '../lib/eda.mjs';
import {parseArgs} from 'node:util';
import {inspectCatalog,searchGroups} from '../lib/part-model.mjs';
import {writeFileSync,workspace} from '../lib/workspace.mjs';

runMain(import.meta.url,async()=>{
  const {positionals:[keyword,libraryUuid],values:v}=parseArgs({allowPositionals:true,
    options:{out:{type:'string'}}});
  if(!keyword?.trim())throw Error('用法 node tools/parts-search.mjs 关键词 [库UUID] [--out 搜索.json]');
  const cli=await connect(),t=workspace.status()?.target;
  if(!t)throw Error('先绑定当前工程');
  await cli.requireDocument(t.kind,t);
  const raw=await cli.exec('return await eda.lib_Device.search(__CLI__.args.keyword,__CLI__.args.libraryUuid||undefined);',
    90000,{keyword,libraryUuid});
  if(!Array.isArray(raw))throw Error('器件库响应缺失');
  const rows=(await inspectCatalog(raw,cli)).map(p=>({...p,modelKeyword:keyword}));
  await cli.requireDocument(t.kind,t);
  const {candidates,review}=searchGroups(rows);
  const result={keyword,procurement:'unverified',total:raw.length,missingIdentity:raw.length-rows.length,
    candidates,review,limits:'立创候选仅通过模型编号与库元数据核验。另核规格、引脚、焊盘、实物尺寸和实际导出。指定料在 review 仍可查看。'};
  if(v.out)writeFileSync(v.out,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify(v.out?{out:v.out,total:raw.length,candidates:candidates.length,
    review:review.map(p=>[p.supplierId,p.modelCheck.status])}:result,null,2));
});
