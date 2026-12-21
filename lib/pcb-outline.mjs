// EasyEDA R uses upper left plus downward height. Treat separate circles as cutouts.
const finite=Number.isFinite;
function rectangle(q){
  let edge;
  if(q[0]==='R'&&q.slice(5).every(v=>v===0))edge=[q[1],q[2]-q[4],q[1]+q[3],q[2]];
  if(q[2]==='L'){
    const a=q.filter(v=>v!=='L');
    if(a.length===10&&a.every(Number.isFinite)&&a[0]===a[8]&&a[1]===a[9]){
      const xs=a.filter((_,i)=>!(i%2)),ys=a.filter((_,i)=>i%2);
      if(new Set(xs).size===2&&new Set(ys).size===2&&
          xs.every((v,i)=>!i||((v===xs[i-1])!==(ys[i]===ys[i-1]))))
        edge=[Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)];
    }
  }
  return edge?.every(finite)&&edge[2]>edge[0]&&edge[3]>edge[1]?edge:null;
}
export function outline(b){
  const all=(b.Polyline??[]).filter(r=>r.Layer===11).map(r=>r.Polygon?.polygon??[]);
  const edges=all.map(rectangle).filter(Boolean);
  const holes=all.filter(q=>q[0]==='CIRCLE'&&q.length>=4&&q.slice(1,4).every(finite)&&q[3]>0)
    .map(([,x,y,r])=>[x-r,y-r,x+r,y+r]);
  const edge=edges.length===1?edges[0]:null;
  return {edge,holes,complex:all.length!==holes.length+Number(!!edge)};
}
export function checkBoardEdge(b){
  const {edge,holes,complex}=outline(b),issues=[];
  if(edge){
    for(const p of b.Pad??[]){
      const [,w,h=w]=p.Pad??[],angle=(p.Rotation??0)*Math.PI/180;
      const c=Math.abs(Math.cos(angle)),s=Math.abs(Math.sin(angle));
      const dx=(w*c+h*s)/2,dy=(w*s+h*c)/2;
      if(p.X-dx<edge[0]-.001||p.Y-dy<edge[1]-.001||p.X+dx>edge[2]+.001||p.Y+dy>edge[3]+.001)
        issues.push({code:'BOARD_EDGE',pad:p.id,net:p.Net});
    }
    for(const [x,y,u,v] of holes)if(x<edge[0]||y<edge[1]||u>edge[2]||v>edge[3])
      issues.push({code:'BOARD_EDGE',cutout:[x,y,u,v]});
  }
  return {edge,holes,complex,issues};
}
