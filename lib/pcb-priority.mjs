// Routing priorities and resource limits are planning policy, never fab rules.
const list=a=>Array.isArray(a)?a:[];
export const clockNet=n=>/(?:^|_)(?:CK|CLK|REFCLK)(?:_?[PN])?$/i.test(n);
const command=n=>/(?:^|_)(?:A\d+|ADDR_?\d+|BA_?\d+|CAS|RAS|ODT|WE|CS|CKE|DRST|RESET)(?:_?N)?\d*$/i.test(n);
export function tasks(b,s){
  const pairs=list(s.highSpeed?.pairs),trunks=list(s.routingPlan?.trunks);
  const pending=new Set(list(b.rats?.items).map(x=>x.net));
  const rows=[];
  for(const spec of pairs)if(spec&&(pending.has(spec.p)||pending.has(spec.n))){
    rows.push({type:'pair',id:spec.p,nets:[spec.p,spec.n],priority:clockNet(spec.p)?0:2,spec});
  }
  for(const spec of trunks)if(spec&&pending.has(spec.net)){
    rows.push({type:'trunk',id:spec.net,nets:[spec.net],priority:1,spec});
  }
  return rows.sort((a,b)=>a.priority-b.priority||list(b.spec.targets).length-list(a.spec.targets).length);
}

export function policyCheck(b,s,issues,missing){
  const cfg=s.routingPlan??{},pairs=list(s.highSpeed?.pairs),trunks=list(cfg.trunks);
  const pads=new Map(),seen=new Set(),paired=new Set();
  for(const p of b.Pad??[])if(p.Net)pads.set(p.Net,(pads.get(p.Net)??0)+1);
  const active=new Set(list(b.rats?.items).map(t=>t.net));
  const memory=[...pads.keys()].some(n=>/DDR|DRAM|DQS\d*_[PN]|^DQ\d+$/i.test(n));
  const names=n=>typeof n==='string'&&n.trim().length>0;
  const valid=n=>Number.isFinite(n)&&n>=0;
  for(const k of [...pairs,...trunks]){
    const pair=pairs.includes(k),nets=pair?[k?.p,k?.n]:[k?.net];
    if(!nets.some(n=>active.has(n)))continue;
    for(const n of nets){
      if(!names(n)||seen.has(n))issues.push('JOINT_NET 重复或无效 '+n);
      seen.add(n);
      if(pair)paired.add(n);
    }
    if(!Array.isArray(k.targets)||!k.targets.length||!k.source){
      missing.push('JOINT_PIN 缺源脚或接收脚 '+nets[0]);continue;
    }
    if(k.targets.length>1&&!['chain','star'].includes(k.topology))
      missing.push('TRUNK_ORDER 缺经过核实的 chain 或 star 拓扑 '+nets[0]);
    if(pair&&(!valid(k.maxDeltaMm)||!valid(k.minGapMil)||!valid(k.maxGapMil)||k.maxGapMil<k.minGapMil))
      missing.push('PAIR_RULE 缺对内最小/最大边距或长度差 '+k.p);
    if(pair&&nets.some(n=>/_[PN]$/i.test(n))&&(!/_P$/i.test(nets[0])||!/_N$/i.test(nets[1])||
       String(nets[0]).slice(0,-2)!==String(nets[1]).slice(0,-2)))
      issues.push('PAIR_PIN 极性网络不属于同一对 '+nets[0]);
    const pins=[k.source,...k.targets];
    if(pair&&pins.some(a=>!Array.isArray(a)||a.length!==2)){issues.push('PAIR_PIN 需成对脚号 '+k.p);continue}
    for(const [i,n] of nets.entries()){
      const identifiers=pins.map(a=>pair?a[i]:a);
      if(!identifiers.every(names)||new Set(identifiers).size!==pins.length||pads.get(n)!==pins.length)
        issues.push('JOINT_PIN 源、负载与端接脚需逐一覆盖 '+n);
    }
  }
  for(const n of active){
    if((/(?:^|_)(?:CK|CLK|DQS\d*|REFCLK)_[PN]$/i.test(n)||list(s.blockedPairs).some(t=>t.p===n||t.n===n))&&!paired.has(n))
      missing.push('PAIR_REQUIRED 缺 highSpeed.pairs '+n);
    if(memory&&command(n)&&pads.get(n)>2&&!seen.has(n))
      missing.push('TRUNK_REQUIRED 多负载网需 routingPlan.trunks '+n);
  }
}

// Scaled defaults are frozen on first use per stage. Reserve up to half
// for unsolved priority groups, and release the share as their work finishes.
export function allocation(b,s,stage,used,net){
  const plan=s.routingPlan,groups=list(plan?.groups);
  const work=tasks(b,s);
  const active=new Set(b.rats.items.map(t=>t.net));
  const protectedGroups=new Set(groups.filter(g=>g.nets.some(n=>active.has(n))&&
    (g.critical||work.some(w=>w.nets.some(n=>g.nets.includes(n))))).map(g=>g.id));
  const group=groups.find(g=>g.nets.includes(net))?.id??net;
  const demand=stage==='probe'?work.reduce((n,w)=>n+w.nets.length*w.spec.targets.length,0)+protectedGroups.size:
    b.rats.items.filter(t=>groups.some(g=>g.nets.includes(t.net))).length;
  const scale=Math.max(1,Math.min(48,Math.ceil(demand/16)));
  const defaults=used.defaults??={maxStates:2000000*scale,maxMs:120000*scale,maxSearches:200*scale};
  const cap={...defaults,...plan?.budgets?.[stage]};
  if(!Object.values(cap).every(x=>Number.isSafeInteger(x)&&x>0))throw Error('阶段预算需正整数');
  used.groups??={};
  const keys=[...protectedGroups],others=keys.filter(k=>k!==group);
  const find=k=>used.groups[JSON.stringify(k)];
  const remain=(limit,key)=>{
    const share=Math.floor(cap[limit]/(2*Math.max(1,keys.length)));
    const reserved=others.reduce((a,k)=>a+Math.max(0,share-(find(k)?.[key]??0)),0);
    return Math.max(0,cap[limit]-used[key]-reserved);
  };
  const remaining={states:remain('maxStates','expanded'),ms:remain('maxMs','searchMs'),searches:remain('maxSearches','searches')};
  used.cap=cap;
  used.available={group,...remaining,reservedFor:others.length};
  const row=used.groups[JSON.stringify(group)]??={group,searches:0,reused:0,expanded:0,searchMs:0,stops:0};
  return {remaining,row};
}
