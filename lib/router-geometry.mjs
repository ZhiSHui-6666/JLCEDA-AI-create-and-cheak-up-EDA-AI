// Coordinates and distances in mil. Identity tolerance never enters physical clearance.
export const sameXY=(x,y,u,v)=>Math.hypot(x-u,y-v)<0.1;
export const touches=(pad,x,y)=>sameXY(pad.X,pad.Y,x,y);
export const roundPad=p=>p.Pad?.[0]==='ELLIPSE'&&p.Pad[1]>0&&(p.Pad[2]??p.Pad[1])===p.Pad[1];
export function padBounds(p) {
  const [,w,h=w]=p.Pad??[],a=(p.Rotation??0)*Math.PI/180;
  if(![w,h].every(d=>Number.isFinite(d)&&d>0))return;
  const c=Math.abs(Math.cos(a)),s=Math.abs(Math.sin(a));
  const x=roundPad(p)?w/2:(w*c+h*s)/2,y=roundPad(p)?w/2:(w*s+h*c)/2;
  return [p.X-x,p.Y-y,p.X+x,p.Y+y];
}
export const profile=Symbol('measured copper');
export function disk(x,y,r){
  const b=[x-r,y-r,x+r,y+r];
  b[profile]=[x,y,x,y,r];
  return b;
}
export function capsule(x,y,u,v,r){
  const b=[Math.min(x,u)-r,Math.min(y,v)-r,Math.max(x,u)+r,Math.max(y,v)+r];
  b[profile]=[x,y,u,v,r];
  return b;
}
export const padObstacle=(p,fallback)=>roundPad(p)?disk(p.X,p.Y,p.Pad[1]/2):padBounds(p)??fallback;
export function expanded(b,m){
  const box=[b[0]-m,b[1]-m,b[2]+m,b[3]+m];
  if(b[profile]){box[profile]=b[profile].slice();box[profile][4]+=m}
  return box;
}
function d2(x,y,u,v,a,b){
  const dx=a-u,dy=b-v,k=Math.min(1,Math.max(0,((x-u)*dx+(y-v)*dy)/(dx*dx+dy*dy||1)));
  return (x-u-dx*k)**2+(y-v-dy*k)**2;
}
export function hitsCurve(a,b,shape){
  const [x,y,u,v,r]=shape,X=a[0],Y=a[1],U=b[0],V=b[1],limit=r*r+1e-9;
  if(x===u&&y===v)return d2(x,y,X,Y,U,V)<=limit;
  const det=(x,y,u,v,a,b)=>(u-x)*(b-y)-(v-y)*(a-x);
  if(det(x,y,u,v,X,Y)*det(x,y,u,v,U,V)<0&&det(X,Y,U,V,x,y)*det(X,Y,U,V,u,v)<0)return true;
  return Math.min(d2(x,y,X,Y,U,V),d2(u,v,X,Y,U,V),d2(X,Y,x,y,u,v),d2(U,V,x,y,u,v))<=limit;
}

// Arbitrary rectangles remain hard. Only an exact, regenerated pad suffix with
// explicit circular opening evidence can be represented as disks.
export function processMasks(b,cfg){
  const raw=cfg?.viaKeepouts??[],src=cfg?.keepouts;
  if(src?.roundOpenings!==true||!src.evidence?.trim()||
    !Number.isFinite(src.marginMil)||src.marginMil<0||!cfg.padRevision||!Array.isArray(src.fixed))return raw;
  const off=raw.length-b.Pad.length;
  if(off<src.fixed.length)return raw;
  return raw.map((box,i)=>{
    const p=b.Pad[i-off];
    if(!p||!roundPad(p))return box;
    const circle=disk(p.X,p.Y,p.Pad[1]/2+src.marginMil);
    return box.length===4&&box.every((x,j)=>Math.abs(x-circle[j])<1e-8)?circle:box;
  });
}

export function endpointCoverage(b){
  const nets=new Map(),matched=new Set(),missing=[],ambiguous=[];
  const add=(n,x,y,id,kind)=>{if(!nets.has(n))nets.set(n,[]);nets.get(n).push({x,y,id,kind})};
  for(const p of b.Pad)add(p.Net,p.X,p.Y,p.id,'pad');
  for(const p of b.Via)add(p.Net,p.X,p.Y,p.id,'via');
  for(const p of [...b.Line,...(b.Arc??[])])for(const k of ['Start','End'])add(p.Net,p[k+'X'],p[k+'Y'],p.id,'wire');
  let total=0;
  for(const t of b.rats.items)for(const pt of [t.start,t.end]){
    total++;
    const refs=(nets.get(t.net)??[]).filter(e=>sameXY(e.x,e.y,pt.x,pt.y));
    const pads=refs.filter(x=>x.kind==='pad');
    if(!refs.length)missing.push(t.net);
    if(pads.length>1)ambiguous.push(t.net);
    if(pads.length===1)matched.add(pads[0].id);
  }
  return {total,matchedPads:matched.size,unmatched:missing.length,ambiguous:ambiguous.length,
    reviewNets:[...new Set([...missing,...ambiguous])].slice(0,12)};
}
