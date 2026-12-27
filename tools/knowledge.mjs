#!/usr/bin/env node
import {readFileSync, inputPath} from '../lib/workspace.mjs';
import {selectLibrary} from './module-library.mjs';
import {existsSync} from 'node:fs';
import { parseArgs } from 'node:util';
import { runMain } from '../lib/eda.mjs';

const dir = new URL('../.dsh/knowledge/', import.meta.url);
const {folder,dataset,synthetic:demo,published}=selectLibrary({demo:process.argv.includes('--demo'),public:process.argv.includes('--public')});
const read = name => JSON.parse(readFileSync(name.startsWith('local/')?new URL(name.slice(6),folder):new URL(name,dir),'utf8'));
const topics = read('topics.json');
const lower = v => String(v).toLowerCase();
const round = n => Math.round(n*1e4)/1e4;

export function nearby(b, ref, limit = 8) {
  const matches = b.components.filter(c => lower(c.ref) === lower(ref));
  if (matches.length !== 1) throw Error('位号缺失或不唯一，先查 show');
  const anchor = matches[0], nets = new Set(anchor.pins.map(p=>p[1]).filter(Boolean));
  const neighbors = b.components.filter(c=>c !== anchor).map(c=>{
    const dx = c.x-anchor.x, dy = c.y-anchor.y;
    const shared = [...new Set(c.pins.map(p=>p[1]).filter(n=>nets.has(n)))];
    return { ref:c.ref, model:c.model, footprint:c.footprint, layer:c.layer,
      dx:round(dx), dy:round(dy), angle:c.angle, distance:round(Math.hypot(dx,dy)), shared };
  }).sort((a,b)=>a.distance-b.distance);
  return {anchor:{...anchor,pins:anchor.pins.slice(0,limit*2)}, pinCount:anchor.pins.length,
    neighbors:neighbors.slice(0,limit), basis:'元件原点差 mil，沿原板坐标轴。角度为原板绝对角度。未测焊盘净距。'};
}

export function trace(b, net, limit = 8, start = 0) {
  if (!b.nets.includes(net)) throw Error('原板未找到该网络，区分大小写');
  const paths = b.paths.filter(p=>p[0]===net);
  const vias = b.vias.filter(p=>p[0]===net);
  const pins = b.components.flatMap(c=>c.pins.filter(p=>p[1]===net).map(p=>c.ref+'.'+p[0]));
  const layers = {};
  for (const [,l,x,y,u,v,w,a] of paths) {
    const s = layers[l] ??= {lines:0, arcs:0, straightMil:0, widths:[]};
    if (a) s.arcs++;
    else { s.lines++; s.straightMil+=Math.hypot(x-u,y-v); }
    if (!s.widths.includes(w)) s.widths.push(w);
  }
  for(const s of Object.values(layers)) s.straightMil=round(s.straightMil);
  return { net,layers,pinCount:pins.length,pathCount:paths.length,viaCount:vias.length,
    pours:b.pours.filter(p=>p[0]===net).map(p=>p[1]), start, pins:pins.slice(start,start+limit),
    paths:paths.slice(start,start+limit).map(p=>p.slice(1)),vias:vias.slice(start,start+limit).map(p=>p.slice(1)),
    format:'mil。线弧 [层,x1,y1,x2,y2,宽,弧角]，孔 [x,y,孔径,外径]。按记录顺序分页，铜区仅列定义层。'};
}

export function search(index, query, opts={}) {
  const words = lower(query).split(/[\s,，]+/).filter(Boolean);
  const limit = opts.limit ?? 5, seen = new Map();
  const matches = (str,w) => lower(str).includes(w);
  const guides = Object.entries(topics).filter(([id,t])=>words.some(w=>id===w||t.match.some(k=>matches(k,w))));
  const rows = [];
  for(const r of index.boards) {
    if(opts.grade&&r.profile?.grade!==opts.grade||opts.bga&&!r.profile?.bgaPinCounts.length)continue;
    if(opts.routed && !r.stats.routedNets || opts.layers && opts.layers!==r.stats.layers) continue;
    const label = [r.id,r.family,r.title,r.chip,...r.chips,...r.sheets].join(' ');
    const score = words.map(w=>matches(r.family,w)?6:matches(label,w)?4:
      r.netNames?.some(n=>matches(n,w))?2:guides.some(([id,t])=>
      r.topics.includes(id) && (id===w || t.match.some(k=>matches(k,w))))?1:0);
    if(score.includes(0)) continue;
    if(seen.has(r.content)) { seen.get(r.content).aliases.push([r.id,r.title]); continue; }
    const out = {grade:r.profile?.grade,stage:r.profile?.stage,bga:r.profile?.bgaPinCounts?.length,title:r.title, family:r.family,chip:r.chip,id:r.id, ...r.stats,aliases:[],note:r.cautions.at(-1)};
    seen.set(r.content,out);
    rows.push([score.reduce((a,v)=>a+v,0),out]);
  }
  rows.sort(([x,a],[y,b])=>y-x||b.routedNets-a.routedNets||b.lines-a.lines);
  return {evidence:index.boards[0]?.evidence??'source-only',matches:rows.length, boards:rows.slice(0,limit).map(x=>x[1]),
    guides:guides.slice(0,limit).map(([id,t])=>({id,check:t.check,sources:(published?[]:t.sources).map(source=>{
      const [key,pages]=source.split(':');
      const doc=index.documents.find(r=>r.id===key);
      return {id:key,title:doc?.title??'当前资料集缺失',pages};
    })}))};
}

async function execute() {
  const {positionals:[cmd='summary',id,key],values} = parseArgs({allowPositionals:true,options:{
    module:{type:'string'},tech:{type:'string'},id:{type:'string'},grade:{type:'string'},bga:{type:'boolean'},limit:{type:'string'}, offset:{type:'string'}, routed:{type:'boolean'},layers:{type:'string'},demo:{type:'boolean'},public:{type:'boolean'}}});
  const limit=Number(values.limit??5), offset=Number(values.offset??0), layers=Number(values.layers??0);
  if(!Number.isInteger(limit)||limit<1||limit>50||!Number.isInteger(offset)||offset<0||
    !Number.isInteger(layers)||layers<0) throw Error('limit 1..50，offset 和 layers 为非负整数');
  if(cmd==='specialists')return (await import('../lib/router-library.mjs')).library({domain:id,module:values.module,id:values.id,tech:values.tech,grade:values.grade,
    layers:values.layers===undefined?undefined:layers,limit:values.limit===undefined?3:limit});
  if(!existsSync(inputPath(new URL('index.json',folder))))throw Error('当前资料集缺少索引');
  const db = read('local/index.json');
  const get = name=>{
    const list=db.boards.filter(r=>r.id.startsWith(name)||lower(r.title)===lower(name)||lower(r.family)===lower(name));
    if(list.length!==1) throw Error('请用 search 查找唯一的模块版本全名或案例编号');
    return list[0];
  };
  const source={dataset,synthetic:demo,
    notice:demo?'当前为合成演示。核对 --demo 或模块库安装状态。':
      published?'脱敏几何参考，未知名称已编号。没有原件、课件正文或工艺验证。':undefined};
  if(values.grade&&!/^Q[0-4]$/.test(values.grade))throw Error('质量等级 Q0 到 Q4');
  if(cmd==='summary') return {...db.summary,grades:db.boards.reduce((g,r)=>{
    const level=r.profile?.grade??'ungraded';g[level]=(g[level]??0)+1;return g;
  },{}),...source,incomplete:db.incomplete};
  if(cmd==='search') return {...source,...search(db,id??'',{limit,layers,routed:values.routed,grade:values.grade,bga:values.bga})};
  if(cmd==='docs') {
    const hits=[];
    for(const doc of db.documents) {
      const pages=read('local/'+doc.id+'.pages.json');
      const terms=pages.flatMap((p,i)=>id&&lower(p).includes(lower(id))?[i+1]:[]);
      if(!id || terms.length || lower(doc.title).includes(lower(id)))
        hits.push({id:doc.id,title:doc.title,pages:doc.pages,unit:doc.unit,hits:terms.slice(0,limit)});
    }
    return hits;
  }
  if(cmd==='page') {
    const doc=db.documents.find(r=>r.id===id);
    if(!doc||!Number.isInteger(+key)||+key<1||+key>doc.pages) throw Error('资料编号或页码无效');
    return {source:doc.id,unit:doc.unit,page:+key,evidence:'source-only',
      text:read('local/'+doc.id+'.pages.json')[key-1].slice(offset,offset+1200)||'无可读文本，请看原图'};
  }
  const r=get(id);
  if(cmd==='profile'){
    if(!r.profile)throw Error('当前案例未分级，请查 --public 或刷新本机库');
    const {purposes,...geometry}=r.profile;
    return {title:r.title,...source,...geometry,purposeCounts:purposes.reduce((m,p)=>{
      const k=p.role+'/'+p.basis;m[k]=(m[k]??0)+1;return m;
    },{}),limits:'统计实际使用层，无法据此恢复物理叠层或证明布通。'};
  }
  const b=read('local/'+r.id+'.json');
  const info={id:r.id,title:r.title,evidence:r.evidence,cautions:r.cautions};
  if(cmd==='show') return {...r,profile:undefined,grade:r.profile?.grade,netNames:undefined,layers:b.layers,
    parts:b.components.filter(c=>key?lower(c.ref+' '+c.model).includes(lower(key)):/^(U|IC|CPU|MCU)\d/.test(c.ref))
      .slice(offset,offset+limit).map(c=>[c.ref,c.model,c.footprint,c.pins.length]),
    nets:b.nets.filter(n=>!key||lower(n).includes(lower(key))).slice(offset,offset+limit)};
  if(cmd==='near') return {...info,...nearby(b,key,limit)};
  if(cmd==='net') return {...info,...trace(b,key,limit,offset)};
  if(cmd==='compare') {
    const other=get(key), c=read('local/'+other.id+'.json');
    const names=x=>new Map(x.components.map(p=>[p.ref,p]));
    const a1=names(b),a2=names(c);
    const moved=[],changed=[],added=[],removed=[];
    for(const ref of new Set([...a1.keys(),...a2.keys()])) {
      const x=a1.get(ref),y=a2.get(ref);
      if(!x) added.push(ref);
      else if(!y) removed.push(ref);
      else if(['model','footprint','value','pins'].some(f=>JSON.stringify(x[f])!==JSON.stringify(y[f]))) changed.push(ref);
      else if(['x','y','angle','layer'].some(f=>x[f]!==y[f])) moved.push(ref);
    }
    return {from:info,to:other.id,delta:Object.fromEntries(Object.keys(r.stats).map(k=>[k,round(other.stats[k]-r.stats[k])])),
      byDesignator:Object.fromEntries(Object.entries({added,removed,changed,moved}).map(([k,v])=>[k,{count:v.length,examples:v.slice(0,limit)}])),
      caution:'原坐标系按位号比较，核对原点、器件和网络后再复用。'};
  }
  throw Error('使用 summary | specialists | search | profile | show | near | net | compare | docs | page');
}

runMain(import.meta.url,async()=>{ console.log(JSON.stringify(await execute(),null,2)); return 0; });
