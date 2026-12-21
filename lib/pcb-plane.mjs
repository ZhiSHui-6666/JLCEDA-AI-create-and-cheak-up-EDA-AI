// Conservative point screening for EasyEDA Pro's *filled* contours.
// The verified PourFills.path encoding uses 10 mil per unit. Other snapshot
// coordinates, including all candidate and anchor points, are in mil.
const finite=Number.isFinite;
const same=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])<1e-4;
function contour(path){
  const invalid=()=>{throw Error('铜区路径缺测、未闭合或格式不支持')};
  if(!Array.isArray(path)||!finite(path[0])||!finite(path[1]))invalid();
  const pts=[[path[0]*10,path[1]*10]];
  let k=2;
  while(k<path.length){
    const arc=path[k]==='ARC';
    if(arc||path[k]==='L')k++;
    const deg=arc?path[k++]:0;
    const u=path[k++],v=path[k++];
    if(![deg,u,v].every(finite)||Math.abs(deg)>180.001||(arc&&!deg))invalid();
    const dest=[10*u,10*v];
    if(arc){
      const [x,y]=pts.at(-1),dx=dest[0]-x,dy=dest[1]-y;
      const angle=deg*Math.PI/180,scale=.5/Math.tan(angle/2);
      const cx=x+dx/2-dy*scale,cy=y+dy/2+dx*scale;
      const start=Math.atan2(y-cy,x-cx),r=Math.hypot(x-cx,y-cy);
      if(!(r>0)||!finite(r))invalid();
      const count=Math.ceil(Math.abs(angle)/Math.min(.1,Math.sqrt(.08/r)));
      if(count>10000)invalid();
      for(let i=1;i<count;i++){
        const a=start+angle*i/count;
        pts.push([cx+r*Math.cos(a),cy+r*Math.sin(a)]);
      }
    }
    pts.push(dest);
  }
  if(pts.length<4||!same(pts[0],pts.at(-1)))invalid();
  return pts;
}

function contains(ring,[x,y]){
  let inside=false;
  for(let i=1;i<ring.length;i++){
    const [a,b]=ring[i-1],[c,d]=ring[i],dx=c-a,dy=d-b;
    const f=Math.min(1,Math.max(0,((x-a)*dx+(y-b)*dy)/(dx*dx+dy*dy||1)));
    if(Math.hypot(x-a-f*dx,y-b-f*dy)<.05)return null;
    if((b>y)!==(d>y)&&x<a+dx*(y-b)/dy)inside=!inside;
  }
  return inside;
}

export function planeFilter(board,net,{layer,anchor,documentId,projectId}){
  if(!board||board.unit!=='mil'||!projectId||!documentId||projectId!==board.target?.projectId||
     documentId!==board.target?.documentId||![1,2].includes(layer)||!Array.isArray(anchor)||
     anchor.length!==2||!anchor.every(finite))throw Error('主铜区筛选需要同一工程、文档、参考层和锚点');
  const pins=[...board.Via.filter(v=>v.ViaType===0),...board.Pad.filter(p=>p.Layer===12&&p.Metallization&&p.Hole)]
    .filter(v=>v.Net===net).map(v=>[v.X,v.Y]);
  const terminal=p=>pins.some(v=>same(v,p));
  const pours=new Set(board.Pour.filter(x=>x.Layer===layer&&x.Net===net).map(x=>x.id));
  const shapes=board.Poured.filter(f=>f.Layer===layer&&pours.has(f.PourPrimitiveId))
    .flatMap(g=>g.PourFills.filter(f=>f.fill===true).map(f=>{
      if(!Array.isArray(f.path)||!f.path.length||f.lineWidth!==0)throw Error('局部实心填充数据不支持');
      return (Array.isArray(f.path[0])?f.path:[f.path]).map(contour);
    }));
  // Only accept the same outer contour, excluding holes and any nested islands.
  const membership=p=>shapes.flatMap((rings,i)=>{
    const flags=rings.map(r=>contains(r,p));
    return flags[0]===true&&flags.slice(1).every(v=>v===false)?[i]:[];
  });
  const main=membership(anchor);
  if(!terminal(anchor)||main.length!==1)throw Error('主地锚点需为已核实的同网通孔或过孔，且唯一落在实心填充中');
  return p=>terminal(p)&&membership(p).includes(main[0]);
}
