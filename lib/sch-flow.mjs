import {segments} from './sch-geometry.mjs';

// Only exact rail names are exempt. In particular SW, BUCK_VIN, FB, VREF and BIAS are signals.
export function isRail(net,plan){
  if(plan?.signalNets?.includes(net))return false;
  return /^(?:[ADPS]?GND|VSS|VCC|VDD|AVDD|DVDD|VIN|VBAT|[+-]?\d+(?:\.\d+)?V\d*)$/i.test(net);
}

export function paths(line){
  if(!Array.isArray(line))throw Error('导线折点缺测');
  if(!Array.isArray(line[0]))return [line];
  return line.every(p=>p.length===2)?[line.flat()]:line;
}

// Only vertices of the same primitive join. Never infer physical continuity
// from a net name, an interior crossing, or disjoint subpaths of the same ID.
function graph(wires){
  const nodes=new Map(),at=new Map(),roots=new Map();
  const root=x=>{
    let y=x;
    while(y.parent!==y)y=y.parent;
    while(x!==y){const p=x.parent;x.parent=y;x=p}
    return y;
  };
  const node=(id,x,y)=>{
    const pos=x+','+y,key=id+':'+pos;
    if(!nodes.has(key)){
      const v={id};v.parent=v;nodes.set(key,v);
      if(!at.has(pos))at.set(pos,[]);
      at.get(pos).push(v);
    }
    return nodes.get(key);
  };
  for(const [i,w] of wires.entries()){
    const id=w.id??'#'+i;
    for(const line of paths(w.line))for(const [a,b,c,d] of segments(line)){
      const u=root(node(id,a,b)),v=root(node(id,c,d));
      if(u!==v)v.parent=u;
    }
  }
  const get=(x,y)=>new Set((at.get(x+','+y)??[]).map(root));
  for(const [i,w] of wires.entries()){
    const id=w.id??'#'+i;
    if(!roots.has(id))roots.set(id,new Set());
    for(const p of paths(w.line))roots.get(id).add(root(node(id,p[0],p[1])));
  }
  return {get,roots};
}

export function auditFlow(sheet,plan,intent,{planning=false}={}){
  const issues=[],missing=[],blocks=[],warnings=[];
  if(!intent||!plan)return {issues,missing:['模块连线检查需要 --layout 和 --intent'],blocks,warnings};
  const {get,roots}=graph(sheet.wires);
  const blockOf=new Map(),local=new Map(),labels=new Map(),marked=new Map(),assigned=new Map();
  const add=(map,key,v)=>{if(!map.has(key))map.set(key,[]);map.get(key).push(v)};
  for(const b of plan.blocks){
    local.set(b,new Map());
    for(const p of b.parts)blockOf.set(p.id??p.ref,b);
  }
  for(const p of sheet.parts){
    const b=blockOf.get(p.id)??blockOf.get(p.ref);
    if(!b){missing.push({ref:p.ref,field:'分区'});continue}
    for(const q of p.pins){
      const pin=p.ref+'.'+q.n;
      if(!Object.hasOwn(intent,pin)){missing.push({pin,field:'引脚意图'});continue}
      const net=intent[pin];
      const links=get(q.x,q.y);
      if(net===null){
        if(links.size)issues.push({code:'显式 NC 接触导线',pin});
        continue;
      }
      if(links.size>1)issues.push({code:'引脚同时接触多个独立导线组',pin,net});
      for(const c of links){
        if(assigned.has(c)&&assigned.get(c)!==net)issues.push({code:'不同意图网络共用导线',net,other:assigned.get(c),pin});
        assigned.set(c,net);
      }
      if(!isRail(net,plan))add(local.get(b),net,{pin,ref:p.ref,links});
    }
  }
  const note=(c,net,n)=>{
    if(assigned.has(c)&&net&&assigned.get(c)!==net)issues.push({code:'导线或旗标网名不符',net,expected:assigned.get(c)});
    if(net)marked.set(c,net);
    if(n)labels.set(c,(labels.get(c)??0)+n);
  };
  for(const f of sheet.flags){
    const links=get(f.x,f.y);
    if(links.size!==1&&!isRail(f.net,plan))issues.push({code:'信号旗标未落在唯一导线顶点',net:f.net});
    for(const c of links)note(c,f.net,1);
  }
  for(const [i,w] of sheet.wires.entries()){
    const n=w.hidden?0:(w.labels?.filter(l=>l.key==='NET'||l.text===w.net).length||Number(!!w.net));
    for(const c of roots.get(w.id??'#'+i))note(c,w.net,n);
  }
  for(const [c,net] of marked)if(!assigned.has(c)&&!isRail(net,plan))
    issues.push({code:'带名信号线未接任何意图引脚',net,wireId:c.id});
  const count=new Map();
  for(const nets of local.values())for(const net of nets.keys())count.set(net,(count.get(net)??0)+1);
  for(const [b,nets] of local){
    const stats={block:b.name,local:0,connected:0,signalLabels:0,bridges:0};
    const problem=(code,net,pins)=>issues.push({code,block:b.name,net,pins:pins.map(p=>p.pin)});
    for(const [net,pins] of nets){
      const nodes=new Set(pins.flatMap(p=>[...p.links]));
      const connected=nodes.size===1&&pins.every(p=>p.links.size===1);
      const marks=[...nodes].reduce((n,c)=>n+(labels.get(c)??0),0);
      stats.signalLabels+=marks;
      if(pins.length>1){
        stats.local++;
        if(connected)stats.connected++;
        else problem('同区信号拆成孤岛，须实体连线',net,pins);
      }
      if(pins.length===1&&!connected)problem('信号端口未接导线',net,pins);
      if(marks>1)problem('同区重复网标',net,pins);
      if(count.get(net)>1){
        stats.bridges++;
        if(![...nodes].some(c=>marked.get(c)===net))problem('跨区信号缺少网名',net,pins);
      }else if(pins.length===1)warnings.push({block:b.name,net,pin:pins[0].pin,detail:'单脚信号，核对跨页或外部端口'});
    }
    for(const net of b.requiredNets??[]){
      const members=nets.get(net)??[];
      if(members.length<2)problem('关键支路缺少同区连接点，核对网络拼写和逐脚意图',net,members);
    }
    const path=b.mainPath??[];
    if(!planning&&stats.local>=2&&!path.length&&!b.pathReason?.trim())
      missing.push({block:b.name,field:'填写 mainPath，多路独立电路可给 pathReason'});
    for(let i=1;i<path.length;i++){
      const refs=path.slice(i-1,i+1);
      if(![...nets.values()].some(ps=>refs.every(ref=>ps.some(p=>p.ref===ref))))
        issues.push({code:'主链相邻器件没有公共信号，检查引脚或 signalNets',block:b.name,refs});
    }
    blocks.push(stats);
  }
  return {issues,missing,warnings,blocks};
}
