// Finite-capacity coarse grid. Never issues a write or a geometric clearance result.
import {Queue} from './router-search.mjs';
import {ruleFor} from './pcb-routing-plan.mjs';
import {tasks} from './pcb-priority.mjs';
import {outline} from './pcb-outline.mjs';
import {padBounds} from './router-geometry.mjs';
const dist=(a,b)=>Math.abs(a[0]-b[0])+Math.abs(a[1]-b[1]);
const key=(l,x,y)=>l+':'+x+':'+y;
export function topology(board,s){
  const jobs=tasks(board,s),used=new Set(jobs.flatMap(j=>j.nets));
  const active=new Set(board.rats.items.map(t=>t.net));
  for(const g of s.highSpeed?.groups??[])for(const [net,source,target] of g.members??[]){
    if(used.has(net)||!active.has(net)||board.Pad.filter(p=>p.Net===net).length!==2)continue;
    jobs.push({id:net,nets:[net],priority:3,type:'bus',bus:g.name,spec:{net,source,targets:[target]}});
    used.add(net);
  }
  return jobs;
}
export function planChannels(b,s,layers,fan,{tileMil=100,rounds=3,maxCells=160000}={},directions={}){
  // Only vary insertion order. No edge cost, layer assignment or rule comes from cases.
  const horizontal=[[1,0],[0,1],[-1,0],[0,-1]];
  const orders={x:[[1,0],[-1,0],[0,1],[0,-1]],y:[[0,1],[0,-1],[1,0],[-1,0]]};
  let guidedExpansions=0;
  const cfg=s.routingPlan??{},edge=outline(b).edge??cfg.bounds;
  if(!edge||edge.length!==4||!edge.every(Number.isFinite)||edge[2]<=edge[0]||edge[3]<=edge[1])
    throw Error('GLOBAL_BOUNDS 缺有效板界');
  if(!(Number.isFinite(tileMil)&&tileMil>=10&&Number.isInteger(rounds)&&rounds>=1&&rounds<=8&&
       Number.isSafeInteger(maxCells)&&maxCells>0&&maxCells<=1000000))throw Error('GLOBAL_LIMIT 网格或预算无效');
  const w=Math.ceil((edge[2]-edge[0])/tileMil),h=Math.ceil((edge[3]-edge[1])/tileMil);
  if(w*h*layers.length>200000)throw Error('GLOBAL_SIZE 增大 tileMil 后重试');
  const pitch=(cfg.widthMil??5)+(cfg.clearanceMil??5),capacity=Math.max(1,Math.floor(tileMil/pitch));
  const xy=(x,y)=>[Math.max(0,Math.min(w-1,Math.floor((x-edge[0])/tileMil))),Math.max(0,Math.min(h-1,Math.floor((y-edge[1])/tileMil)))];
  const box=([l,x,y])=>({layer:l,box:[edge[0]+tileMil*x,edge[1]+tileMil*y,
    Math.min(edge[2],edge[0]+tileMil*(x+1)),Math.min(edge[3],edge[1]+tileMil*(y+1))]});
  const cells=new Map(),costCell=(l,x,y)=>{
    const k=key(l,x,y);
    if(!cells.has(k))cells.set(k,{k,l,x,y,occupied:0,history:0,load:0,owners:new Map(),zones:[]});
    return cells.get(k);
  };
  function occupy(l,r,weight,allowed){
    if(!r)return;
    const [x0,y0]=xy(r[0],r[1]),[x1,y1]=xy(r[2],r[3]);
    for(const layer of layers)if(l===12||l===layer)
      for(let x=x0;x<=x1;x++)for(let y=y0;y<=y1;y++){
        const c=costCell(layer,x,y);
        if(allowed)c.zones.push(allowed);
        else c.occupied+=weight;
      }
  }
  for(const p of b.Pad)occupy(p.Layer,padBounds(p),.55);
  for(const p of b.Via)occupy(12,[p.X,p.Y,p.X,p.Y],1);
  for(const p of b.Line){
    const steps=Math.max(1,Math.ceil(Math.hypot(p.EndX-p.StartX,p.EndY-p.StartY)/tileMil*2));
    if(steps>100000)throw Error('GLOBAL_LINE 长度异常');
    const visited=new Set();
    for(let k=0;k<=steps;k++){
      const [x,y]=xy(p.StartX+(p.EndX-p.StartX)*k/steps,p.StartY+(p.EndY-p.StartY)*k/steps);
      visited.add(costCell(p.Layer,x,y));
    }
    for(const c of visited)c.occupied+=Math.max(1,Math.ceil(p.LineWidth/pitch));
  }
  for(const r of outline(b).holes)occupy(12,r,capacity);
  for(const g of cfg.groups??[])if(g.exclusive)for(const l of g.layers??[])occupy(l,g.box,0,g.nets);
  for(const g of s.copperPlan??[])occupy(g.layer,g.exclusiveMil??g.zoneMil,0,[g.net]);
  const jobs=topology(b,s),byNet=new Map(),links=[],skipped=[];
  for(const j of jobs)for(const n of j.nets)byNet.set(n,j);
  const pins=new Map(),pads=new Map(b.Pad.map(p=>[p.id,p]));
  for(const c of b.Component)for(const q of c.Pads??[]){
    const p=pads.get(c.id+q.primitiveId);
    if(p)pins.set(c.Designator+'.'+p.PadNumber,p);
  }
  const reserved=new Set((s.copperPlan??[]).filter(z=>['reference','power'].includes(z.role)).map(z=>z.net));
  function connect(net,a,z,id,priority,width){
    const g=ruleFor(s,net),ls=(g?.layers??layers).filter(x=>layers.includes(x));
    if(!ls.length||!a||!z){skipped.push(net);return}
    const from=xy(a.X??a.x,a.Y??a.y),to=xy(z.X??z.x,z.Y??z.y);
    const allowed=ls.filter(l=>{
      const viaCount=[a,z].filter(p=>p.Layer!=null&&p.Layer!==12&&p.Layer!==l).length;
      return viaCount<=Math.max(0,(g?.maxVias??2)-b.Via.filter(v=>v.Net===net).length);
    });
    links.push({id,net,from,to,priority,weight:width,ls:allowed,primary:ls[0],access:[a.Layer,z.Layer],path:[]});
  }
  for(const j of jobs){
    const seq=[j.spec.source,...j.spec.targets];
    for(let k=1;k<seq.length;k++){
      const pin=i=>pins.get(j.type==='pair'?seq[i]?.[0]:seq[i]);
      connect(j.id,pin(j.spec.topology==='star'?0:k-1),pin(k),j.id,j.priority,j.nets.length);
    }
  }
  for(const r of b.rats.items)if(!byNet.has(r.net)&&!reserved.has(r.net))connect(r.net,r.start,r.end,r.net,4,1);
  const blocked=new Set((fan?.blocked??[]).map(t=>t.net));
  links.sort((a,z)=>a.priority-z.priority||Number(blocked.has(z.net))-Number(blocked.has(a.net))||
    a.ls.length-z.ls.length||dist(a.from,a.to)-dist(z.from,z.to)||a.id.localeCompare(z.id));
  const cap=c=>Math.max(0,capacity-Math.ceil(c.occupied));
  const demand=(p,n)=>{for(const c of p.path){
    c.load+=p.weight*n;
    const count=(c.owners.get(p.id)??0)+n;
    if(count)c.owners.set(p.id,count);else c.owners.delete(p.id);
  }};
  let expanded=0;
  function search(p){
    const q=new Queue(),best=new Map();
    function visit(l,x,y,g,prev){
      if(x<0||x>=w||y<0||y>=h)return;
      const c=costCell(l,x,y);
      const overflow=Math.max(0,c.load+p.weight-cap(c));
      const cost=g+1+c.history+overflow*5+c.load/Math.max(1,cap(c))+
        (c.zones.some(z=>!z.includes(p.net))?100:0);
      if((best.get(c.k)??Infinity)<=cost)return;
      best.set(c.k,cost);q.push({c,g:cost,prev,f:cost+dist([x,y],p.to)});
    }
    for(const l of p.ls)visit(l,...p.from,(l===p.primary?0:1)+p.access.filter(x=>x!=null&&x!==12&&x!==l).length,null);
    while(q.a.length&&expanded<maxCells){
      const node=q.pop(),{c,g}=node;
      if(best.get(c.k)!==g)continue;
      expanded++;
      if(c.x===p.to[0]&&c.y===p.to[1]){
        const path=[];for(let a=node;a;a=a.prev)path.push(a.c);
        return path.reverse();
      }
      const order=orders[directions[c.l]];
      if(order)guidedExpansions++;
      for(const [dx,dy] of order??horizontal)visit(c.l,c.x+dx,c.y+dy,g,node);
    }
  }
  const history=[];
  let chosen,score=Infinity,chosenRound=0;
  for(let k=0;k<rounds&&expanded<maxCells;k++){
    let rerouted=0;
    for(const p of links){
      if(expanded>=maxCells)break;
      if(k&&p.path.length&&!p.path.some(c=>c.load>cap(c)))continue;
      demand(p,-1);
      const path=search(p);
      if(path){if(k)rerouted++;p.path=path}
      demand(p,1);
    }
    let excess=0;
    for(const c of cells.values())if(c.load>cap(c)){const delta=c.load-cap(c);c.history+=delta*2;excess+=delta}
    history.push({round:k+1,excess,rerouted});
    const loss=excess+links.filter(p=>!p.path.length).length*1000000;
    if(loss<score){score=loss;chosen=links.map(p=>p.path);chosenRound=k+1}
    if(!excess)break;
  }
  if(chosen)links.forEach((p,i)=>{demand(p,-1);p.path=chosen[i];demand(p,1)});
  const byId=new Map();
  for(const p of links){
    if(!byId.has(p.id))byId.set(p.id,{id:p.id,priority:p.priority,corridors:[],conflicts:new Set(),pressure:0,missing:0});
    const row=byId.get(p.id);
    if(!p.path.length){row.missing++;continue}
    for(const c of p.path){
      row.corridors.push(box([c.l,c.x,c.y]));
      row.pressure+=Math.max(0,c.load-cap(c));
      if(c.load>cap(c))for(const id of c.owners.keys())if(id!==p.id)row.conflicts.add(id);
    }
  }
  const routes=[...byId.values()].map(r=>({...r,conflicts:[...r.conflicts],constrained:blocked.has(r.id)}));
  routes.sort((a,z)=>a.priority-z.priority||Number(z.constrained)-Number(a.constrained)||z.pressure-a.pressure);
  return {tileMil,expanded,guidedExpansions,history,chosenRound,skipped,routes,unplanned:skipped.length+links.filter(p=>!p.path.length).length,
    layers:layers.map(layer=>({layer,reference:cfg.references?.[layer],paths:links.filter(p=>p.path[0]?.l===layer).length})),
    notice:'粗通道用于排序和引导。障碍、线宽、回流与换层在详细寻路和交付时复核。'};
}
