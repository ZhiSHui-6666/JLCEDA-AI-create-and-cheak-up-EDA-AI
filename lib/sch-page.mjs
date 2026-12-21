import {union,overlap,inside,validBox} from './sch-geometry.mjs';
import {grow,inset,spacing} from './sch-zones.mjs';

// Select the current page inside the client so only that page crosses MCP.
async function activeSvg(eda,page){
  const file=await eda.sch_ManufactureData.getSvgFile('schematic');
  if(!file?.size)throw Error('空 SVG');
  const data=new Uint8Array(await file.arrayBuffer()),dec=new TextDecoder('utf-8',{fatal:true});
  if(data[0]!==80||data[1]!==75)return dec.decode(data);
  const view=new DataView(data.buffer),u16=i=>view.getUint16(i,true),u32=i=>view.getUint32(i,true);
  let end=data.length-22;
  while(end>=Math.max(0,data.length-65557)&&u32(end)!==0x06054b50)end--;
  if(end<0||u32(end)!==0x06054b50)throw Error('SVG ZIP 目录缺失');
  const found=[];
  let cursor=u32(end+16);
  for(let i=0;i<u16(end+10);i++){
    if(u32(cursor)!==0x02014b50)throw Error('SVG ZIP 目录错误');
    const size=u16(cursor+28),name=dec.decode(data.slice(cursor+46,cursor+46+size)).split('/').at(-1);
    if(name.endsWith('.svg')&&(name===page+'.svg'||name.includes('-'+page+'_')))
      found.push([u32(cursor+42),u16(cursor+10),u32(cursor+20),u32(cursor+24)]);
    cursor+=46+size+u16(cursor+30)+u16(cursor+32);
  }
  if(found.length!==1)throw Error('SVG ZIP 无法唯一匹配活动页');
  const [pos,method,compressed,raw]=found[0],start=pos+30+u16(pos+26)+u16(pos+28);
  if(raw>16000000||u32(pos)!==0x04034b50||![0,8].includes(method))throw Error('活动页格式或大小不支持');
  const body=data.slice(start,start+compressed);
  const bytes=method===0?body:new Uint8Array(await new Response(new Blob([body]).stream()
    .pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
  if(raw!==bytes.length)throw Error('SVG 缺测');
  return dec.decode(bytes);
}
export async function exportPage(cli,target){
  await cli.requireDocument('schematic',target);
  const s=await cli.exec('return await ('+activeSvg.toString()+')(eda,__CLI__.args.page);',60000,{page:target.pageName});
  await cli.requireDocument('schematic',target);
  return s;
}

export function titleFromSvg(svg,page){
  if(!validBox(page))throw Error('缺少图幅');
  const [a,b,w,h]=page;
  const attr=s=>Object.fromEntries([...s.matchAll(/([\w:-]+)\s*=\s*["']([^"']*)["']/g)].map(m=>[m[1],m[2]]));
  const root=attr(svg.match(/<svg\b[^>]*>/)?.[0]??'');
  const vb=root.viewBox?.split(/[\s,]+/).map(Number);
  if(!vb||vb.length!==4||!vb.every(Number.isFinite)||Math.abs(vb[0]+vb[2]/2-(w+a)/2)>1||
     Math.abs(vb[1]+vb[3]/2+(h+b)/2)>1||vb[2]<w-a||vb[3]<h-b||vb[2]>w-a+50||vb[3]>h-b+50)
    throw Error('SVG 图幅或坐标系与方案不符');
  const groups=new Map(),parents=[!!root.transform];
  for(const [s] of svg.matchAll(/<\/?(?:g|rect)\b[^>]*>/g)){
    if(s.startsWith('</g')){parents.pop();continue}
    if(s.startsWith('<g')){if(!s.endsWith('/>'))parents.push(parents.at(-1)||!!attr(s).transform);continue}
    const r=attr(s),m=r.id?.match(/^table-(.+)-[^-]+-fill-rect$/);
    if(!m)continue;
    if(r.transform||parents.at(-1))throw Error('标题栏存在未支持的坐标变换');
    const x=Number(r.x),y=-Number(r.y),box=[x,y-Number(r.height),x+Number(r.width),y].map(t=>Math.round(t*1000)/1000);
    if(!validBox(box))throw Error('标题栏单元格无效');
    if(!groups.has(m[1]))groups.set(m[1],[]);
    groups.get(m[1]).push(box);
  }
  const matches=[...groups.values()].filter(g=>g.length>=2).map(union)
    .filter(q=>inside(q,page)&&q[2]>=w-(w-a)*.1&&q[1]<=b+(h-b)*.1);
  if(matches.length!==1)throw Error('无法唯一识别右下角标题栏，核对实际 SVG 模板');
  return matches[0];
}
export function withTitle(d,svg){
  const titleBox=titleFromSvg(svg,d.area);
  return {...d,titleBox,keepouts:[titleBox,...(d.keepouts??[]).filter(q=>String(q)!==String(titleBox))]};
}
export function verifyPage(sheet,plan,svg){
  const actual=titleFromSvg(svg,[0,0,sheet.width,sheet.height]);
  if(!plan?.keepouts?.some(q=>inside(actual,q)))throw Error('方案禁区未覆盖实测标题栏，重新 plan --template');
  return {actual,...coverage(plan,plan.blocks.map(b=>b.box))};
}

function unionArea(boxes){
  const xs=[...new Set(boxes.flatMap(b=>[b[0],b[2]]))].sort((a,b)=>a-b);
  let sum=0;
  for(let i=1;i<xs.length;i++){
    let y=-Infinity;
    for(const q of boxes.filter(b=>b[0]<xs[i]&&b[2]>xs[i-1]).sort((a,b)=>a[1]-b[1])){
      sum+=Math.max(0,q[3]-Math.max(q[1],y))*(xs[i]-xs[i-1]);y=Math.max(y,q[3]);
    }
  }
  return sum;
}
export function coverage(d,boxes){
  const r=spacing(d),page=inset(d.area,r.page);
  const clip=q=>q.map((v,i)=>i<2?Math.max(v,page[i]):Math.min(v,page[i]));
  const banned=(d.keepouts??[]).map(q=>clip(grow(q,r.keepout))).filter(validBox);
  const reserved=unionArea(banned),usable=unionArea([page])-reserved;
  const covered=unionArea([...banned,...boxes.map(clip).filter(validBox)])-reserved;
  return {usable,covered,framePercent:usable>0?Math.round(1000*covered/usable)/10:0};
}

// Grow into empty strips only. The regular placement and signal checks still
// run on every candidate. Never reflow a locked frame or a repair.
export function compactFrames(d,boxes){
  const r=spacing(d),rim=inset(d.area,r.page),from=boxes.map(b=>b.slice());
  const valid=(q,i)=>validBox(q)&&inside(q,rim)&&!d.keepouts.some(t=>overlap(q,t,r.keepout))&&
    !from.some((t,j)=>i!==j&&overlap(q,t,r.frame));
  if(!from.every(valid)||d.blocks.some(b=>b.locked||b.parts.some(p=>p.locked)))return boxes;
  const order=from.map((_,i)=>i).sort((i,j)=>d.blocks[j].parts.length-d.blocks[i].parts.length);
  for(const i of order)for(const side of [2,1,0,3]){
    const q=from[i],axis=side%2,sign=side<2?-1:1;
    const edges=[rim[side],...d.keepouts.map(b=>b[(side+2)%4]-sign*r.keepout),
      ...from.map(b=>b[(side+2)%4]-sign*r.frame)];
    // Limit empty growth for sparse modules.
    const limit=(boxes[i][axis+2]-boxes[i][axis])*.55;
    for(const x of edges.sort((a,b)=>sign*(b-a))){
      const trial=q.slice();trial[side]=x;
      if((x-q[side])*sign>0&&Math.abs(x-q[side])<=limit&&valid(trial,i)){q[side]=x;break}
    }
  }
  return from;
}
