import {contains,validBox,digest} from './pcb-strategy.mjs';

const len=l=>Math.hypot(l.StartX-l.EndX,l.StartY-l.EndY);
const critical=n=>/DDR|DQS|CLK|OSC|USB_D|CK_[NP]/i.test(n);
const round=x=>Math.round(x*100)/100;
const byId=a=>new Map(a.map(r=>[r.id,r]));
const names=b=>new Set(b.Line.map(l=>l.Net));
const signatures=(b,net)=>b.Line.filter(l=>l.Net===net).map(l=>[l.Layer,l.LineWidth,
  ...[[l.StartX,l.StartY],[l.EndX,l.EndY]].sort()]).map(JSON.stringify).sort();
export function netMetrics(b,net){
  const ls=b.Line.filter(l=>l.Net===net),vias=b.Via.filter(v=>v.Net===net);
  return {net,lengthMm:round(ls.reduce((a,l)=>a+len(l),0)*.0254),vias:vias.length,
    layers:[...new Set(ls.map(l=>l.Layer))].sort((a,b)=>a-b),lines:ls.length};
}

// Path lengths are planar. Split only on verified centerline contacts, never
// infer a path from the sum of all branches in a multi-drop network.
export function paths(b,net,source,rounded=true){
  const vias=b.Via.filter(v=>v.Net===net),pads=b.Pad.filter(p=>p.Net===net);
  const pin=p=>b.Component.filter(c=>c.id&&p.id.startsWith(c.id)).sort((a,z)=>z.id.length-a.id.length)[0]?.Designator+'.'+p.PadNumber;
  const root=pads.find(p=>pin(p)===source);
  if(!root)throw Error('源焊盘缺测 '+net+' '+source);
  const id=(x,y,z)=>[Math.round(x*1000),Math.round(y*1000),vias.some(v=>Math.hypot(x-v.X,y-v.Y)<.0005)?'via':z].join(',');
  const adj=new Map(),link=(a,c,l)=>{if(!adj.has(a))adj.set(a,[]);adj.get(a).push([c,l])};
  const lines=b.Line.filter(l=>l.Net===net);
  const cuts=[...vias,...pads,...lines.flatMap(l=>[{X:l.StartX,Y:l.StartY,Layer:l.Layer},{X:l.EndX,Y:l.EndY,Layer:l.Layer}])];
  for(const l of lines){
    const {StartX:x,StartY:y,Layer:z}=l,dx=l.EndX-x,dy=l.EndY-y,s=len(l);
    if(!s)continue;
    const list=[0,1];
    for(const v of cuts){
      if(v.Layer!=null&&v.Layer!==z)continue;
      const t=((v.X-x)*dx+(v.Y-y)*dy)/(s*s);
      if(t>0&&t<1&&Math.hypot(v.X-x-t*dx,v.Y-y-t*dy)<.0005)list.push(t);
    }
    list.sort((a,c)=>a-c);
    const at=t=>id(x+t*dx,y+t*dy,z);
    for(let j=1;j<list.length;j++){
      const a=list[j-1],c=list[j],m=(c-a)*s*.0254;
      if(m>0){link(at(a),at(c),m);link(at(c),at(a),m)}
    }
  }
  const pid=p=>id(p.X,p.Y,p.Layer),d=new Map(),q=[[pid(root),0]];
  while(q.length){
    q.sort((a,c)=>c[1]-a[1]);const [k,v]=q.pop();
    if(d.has(k))continue;d.set(k,v);
    for(const [u,m] of adj.get(k)??[])if(!d.has(u))q.push([u,v+m]);
  }
  return Object.fromEntries(pads.filter(p=>p!==root).map(p=>[pin(p),d.has(pid(p))?(rounded?round(d.get(pid(p))):d.get(pid(p))):null]));
}

export function highSpeed(b,policy={}){
  const all=names(b),pairs=[],issues=[],missing=[];
  const lookup=(net,source)=>{
    try{return paths(b,net,source)}
    catch(e){missing.push(e.message);return {}}
  };
  const specs=[...(policy.pairs??[])];
  for(const n of all){
    const m=n.match(/^(.*(?:DQS\d*|CK|CLK))_([PN])$/i);
    if(m&&!specs.some(p=>p.p===m[1]+'_P'||p.n===m[1]+'_N'))specs.push({p:m[1]+'_P',n:m[1]+'_N'});
  }
  for(const spec of specs){
    const {p,n,source,targets,maxDeltaMm}=spec;
    const pos=netMetrics(b,p),neg=netMetrics(b,n);
    const row={p:pos,n:neg,branches:[]};pairs.push(row);
    if(!pos.lines||!neg.lines){missing.push(p+' / '+n+' 缺走线');continue}
    if(pos.layers.join()!==neg.layers.join())issues.push(p+' / '+n+' 差分用层不同');
    if(pos.vias!==neg.vias)issues.push(p+' / '+n+' 差分换孔数不同');
    if(!Array.isArray(source)||source.length!==2||!Array.isArray(targets)||!targets.length){
      missing.push(p+' / '+n+' 缺源脚、目标与成对路径预算');continue;
    }
    const [a,c]=[p,n].map((net,i)=>lookup(net,source[i]));
    for(const [x,y] of targets){
      const valid=Number.isFinite(a[x])&&Number.isFinite(c[y]);
      const delta=valid?round(Math.abs(a[x]-c[y])):null;
      row.branches.push({to:[x,y],pMm:a[x],nMm:c[y],deltaMm:delta});
      if(!valid||!(Number.isFinite(maxDeltaMm)&&maxDeltaMm>=0))missing.push(p+' '+x+' 缺平面路径或项目长度预算');
      else if(delta>maxDeltaMm)issues.push(p+' '+x+' 路径差超预算 '+delta+' mm');
    }
  }
  const groups=[],covered=new Set();
  for(const g of policy.groups??[]){
    if(!Array.isArray(g?.members)||g.members.some(m=>!Array.isArray(m)||m.length!==3)){
      missing.push('高速组缺网名、源脚或接收脚');continue;
    }
    const values=g.members.map(([net,start,end])=>lookup(net,start)[end]);
    for(const [net] of g.members)covered.add(net);
    if(values.length<2||!values.every(Number.isFinite)||!(Number.isFinite(g.maxSpreadMm)&&g.maxSpreadMm>=0)){
      missing.push(g.name+' 缺组内路径或预算');continue;
    }
    const spread=round(Math.max(...values)-Math.min(...values));
    groups.push({name:g.name,values,spread});
    if(spread>g.maxSpreadMm)issues.push(g.name+' 组内偏差超预算 '+spread+' mm');
  }
  const omitted=[...all].filter(n=>/^DDR\w*_(?:DQ|DM)_?\d+$/i.test(n)&&!covered.has(n));
  if(omitted.length)missing.push('缺数据组路径预算 '+omitted.length+' 网 '+omitted.slice(0,4).join(','));
  return {pairs,groups,issues,missing,limits:'中心线平面长度，过孔按通孔中心换层。分支、孔桶、封装时延、阻抗和耦合须另核。'};
}

export function compare(before,after,scope={}){
  const problems=new Set(),changed=[],added=[],affected=new Set(),growth=[];
  const fail=s=>problems.add(s);
  if(!before.target?.projectId||!before.target?.documentId||digest(before.target)!==digest(after.target)||
    before.unit!=='mil'||after.unit!=='mil')throw Error('快照工程、文档或单位不一致');
  for(const k of ['Component','Pad','Arc','Polyline','Pour','Poured','Fill','stack','layerList','rules']){
    const norm=v=>Array.isArray(v)?v.map(x=>digest(x)).sort():v;
    if(before[k]==null||after[k]==null||digest(norm(before[k]))!==digest(norm(after[k])))fail('冻结对象变化或缺测 '+k);
  }
  const nets=new Set(scope.nets??[]),allowed=new Set(scope.ids??[]);
  const active=validBox(scope.bounds)&&nets.size>0&&nets.size<=3&&Array.isArray(scope.layers)&&scope.layers.length>0;
  const check=(k,r,old)=>{
    affected.add(r.Net);
    if(!active||!nets.has(r.Net))fail('超出网名或局部范围');
    if(old&&(!allowed.has(r.id)||r.PrimitiveLock!==false))fail('未授权图元、锁定或锁态缺测');
    const points=k==='Line'?[[r.StartX,r.StartY],[r.EndX,r.EndY]]:[[r.X,r.Y]];
    const m=(k==='Line'?r.LineWidth:r.Diameter)/2;
    if(!Number.isFinite(m)||m<=0||!active||points.some(([x,y])=>!contains(scope.bounds,[x-m,y-m])||!contains(scope.bounds,[x+m,y+m])))
      fail('修改超出边界或几何无效');
    if(k==='Line'&&!scope.layers?.includes(r.Layer))fail('未授权走线层');
    if(k==='Via'&&!scope.viaEvidence?.trim())fail('孔影响多层，缺换孔和回流依据');
  };
  for(const k of ['Line','Via']){
    const a=byId(before[k]),c=byId(after[k]);
    if(a.size!==before[k].length||c.size!==after[k].length||[...a.keys(),...c.keys()].some(id=>!id))throw Error('图元标识缺失或重复');
    for(const [id,r] of a){
      if(c.has(id)&&digest(c.get(id))===digest(r))continue;
      check(k,r,true);changed.push(id);
      if(c.has(id)&&r.Net!==c.get(id).Net)fail('禁止改网');
    }
    for(const [id,r] of c){
      if(a.has(id)&&digest(a.get(id))===digest(r))continue;
      check(k,r,false);added.push(id);
    }
  }
  if(changed.length>0&&!added.length)fail('禁止先清线再规划');
  if(changed.length>0&&changed.length>=before.Line.length+before.Via.length)fail('禁止清板');
  if(changed.length>64||added.length>64)fail('超出局部替换批量');
  if(!changed.length&&!added.length)fail('无替换内容');
  const pairs=[...(scope.pairs??[])];
  const explained=net=>typeof scope.justification?.[net]==='string'&&scope.justification[net].trim();
  for(const net of affected){
    if(!net)continue;
    const m=net.match(/^(.*(?:DQS\d*|CK|CLK))_([PN])$/i);
    if(m)pairs.push([m[1]+'_P',m[1]+'_N']);
    if(scope.frozen?.includes(net))fail('禁止修改冻结网络 '+net);
    const a=netMetrics(before,net),c=netMetrics(after,net);
    if(a.lines&&!c.lines)fail('已布网络被清空 '+net);
    const limit=critical(net) ? 0.1 : 0.2;
    if(a.lengthMm>0&&c.lengthMm>a.lengthMm*(1+limit)&&!explained(net)){
      growth.push({net,before:a.lengthMm,after:c.lengthMm});fail('长度回退未说明 '+net);
    }
    if(c.vias>a.vias&&!explained(net))fail('新增过孔缺依据 '+net);
  }
  for(const [p,n] of pairs)if(affected.has(p)!==affected.has(n))fail('差分必须成对评审 '+p+' '+n);
  if(!before.rats?.items||!after.rats?.items||[before,after].some(b=>b.rats.hasMore!==false||b.rats.total!==b.rats.items.length))
    fail('飞线回读缺测');
  else{
    const count=(b,n)=>b.rats.items.filter(i=>i.net===n).length;
    for(const n of new Set(after.rats.items.map(i=>i.net)))if(count(after,n)>count(before,n))fail('新增未连分支 '+n);
  }
  const old=names(before),fresh=names(after);
  const newRoutes=[...fresh].filter(n=>!old.has(n));
  const changedRoutes=[...old].filter(n=>!fresh.has(n)||digest(signatures(before,n))!==digest(signatures(after,n)));
  return {status:problems.size?'BLOCKED':'SCOPE-ONLY',issues:[...problems],changed,added,affected:[...affected],growth,changedRoutes,newRoutes,
    base:digest([before.target,before.Line,before.Via,before.stack]),limits:'仅比较修改范围与回退。候选不得冒用现场飞线、DRC 或门禁结论。'};
}
