// Maintainer tool. Only derive from the packaged, anonymised PCB dataset.
import {readData,copperData} from '../lib/copper-library.mjs';
import {writeFileSync,realpathSync,lstatSync,existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';

const index=readData('public/index.json'),cases=[];
// Only describe design boundaries. Do not subtract holes or infer effective copper.
function outline(path){
  if(path.length!==1||!Array.isArray(path[0]))return {shape:'complex',contours:path.length};
  const p=path[0], round=n=>+Math.abs(n*.0254).toFixed(3);
  if(p[0]==='R'&&p.slice(1,5).every(Number.isFinite)&&!p[5])
    return {shape:'rectangle',spanMm:[round(p[3]),round(p[4])]};
  const v=p.filter(t=>t!=='L');
  if(v.length<6||v.length%2||!v.every(Number.isFinite))return {shape:'complex'};
  const axis=k=>v.filter((_,i)=>i%2===k),span=a=>round(Math.max(...a)-Math.min(...a));
  return {shape:'polygon',vertices:v.length/2,spanMm:[span(axis(0)),span(axis(1))]};
}
const samples=[];
for(const entry of index.boards){
  if(!/^[0-9a-f]+-[0-9a-f]+$/.test(entry.id))throw Error('公开模块编号异常');
  const b=readData('public/'+entry.id+'.json');
  const profile=entry.profile;
  if(!profile||profile.purposes?.length!==b.pours.length||
    profile.grade!==(entry.stats.routedNets?'Q1':'Q0')||
    profile.byLayer.reduce((n,r)=>n+r.segments,0)!==b.paths.filter(p=>p[0]).length)throw Error('案例质量或用途未同步');
  if(!b.pours?.length)continue;
  samples.push({module:entry.title,definitions:b.pours.length});
  for(const [i,p] of b.pours.entries()){
    const [net,layer,path]=p;
    if(b.unit!=='mil'||!Array.isArray(path))throw Error('公开轮廓格式异常');
    const {role,basis,rule}=profile.purposes[i];
    if(!['power','switch','sensitive','reference','unknown'].includes(role)||
       !['name-only','pin-map','review'].includes(basis))throw Error('非标准用途证据');
    cases.push({id:entry.id+'-'+(i+1),module:entry.title,source:entry.id,definition:i+1,net,layer,
      layers:Object.keys(b.layers).length,outline:outline(path),hint:role,basis,rule,grade:profile.grade,pins:b.components.reduce((n,c)=>n+c.pins.filter(pin=>pin[1]===net).length,0),
      vias:b.vias.filter(v=>v[0]===net).length,hash:createHash('sha256').update(JSON.stringify(p)).digest('hex')});
  }
}
const db={evidence:'公开脱敏铺铜定义。用途在原始资料中判别后脱敏，pin-map 为脚表匹配，name-only 仅供初筛，孔和引脚是全板同网数量。填充、连通、温升和工艺均未验证。',cases};
const stats={boards:index.boards.length,modules:samples.length,definitions:cases.length,
  basis:cases.reduce((c,r)=>({...c,[r.basis]:(c[r.basis]??0)+1}),{}),
  hints:cases.reduce((c,r)=>({...c,[r.hint]:(c[r.hint]??0)+1}),{})};
const mode=process.argv[2];
if(mode==='--install'){
  const dir=fileURLToPath(new URL('../.dsh/knowledge/copper',import.meta.url));
  const dest=join(dir,'cases.json');
  if(realpathSync(dir)!==dir||existsSync(dest)&&(lstatSync(dest).isSymbolicLink()||lstatSync(dest).nlink!==1))throw Error('拒绝链接目标');
  writeFileSync(dest,JSON.stringify(db,null,2)+'\n');
}else if(mode==='--check'){
  if(!isDeepStrictEqual(db,copperData('cases')))throw Error('公开铺铜案例待重新生成');
}else if(mode==='--summary')stats.samples=samples;
else throw Error('build-copper.mjs --summary|--check|--install');
console.log(JSON.stringify(stats));
