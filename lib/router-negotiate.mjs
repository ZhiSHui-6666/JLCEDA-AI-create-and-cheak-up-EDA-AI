// Counts distinct task IDs. A budget stop without search is not a failed path.
export function coverageOf(order,attempts,reports,failures){
  const tried=new Set(attempts.filter(t=>t.stop!=='stage-budget').map(a=>a.id));
  const untried=order.filter(j=>!tried.has(j.id)).map(j=>j.id);
  const pending=[...new Set(failures.map(f=>f.id))];
  return {untried,coverage:{total:order.length,attempted:order.length-untried.length,
    passed:reports.length,blocked:pending.length,untried:untried.length,complete:!pending.length&&!untried.length}};
}
// Isolated transaction over previously generated shadow routes, never physical copper.
export const enginePlan=Symbol('planner context');
export function negotiate(jobs,channels,attempt,limits={}){
  const {maxRipups=4,maxVictims=2}=limits;
  if(![maxRipups,maxVictims].every(Number.isSafeInteger)||maxRipups<0||maxRipups>32||maxVictims<1||maxVictims>4)
    throw Error('NEGOTIATION_LIMIT 局部预算无效');
  const rank=new Map(channels.routes.map((r,i)=>[r.id,{...r,i}]));
  const order=[...jobs].sort((a,b)=>a.priority-b.priority||(rank.get(a.id)?.i??Infinity)-(rank.get(b.id)?.i??Infinity));
  let kept=[],ripups=0;
  const failures=[],events=[],attempts=[];
  const run=(job,others)=>{
    const result=attempt(job,others.flatMap(k=>k.result.parts),rank.get(job.id));
    attempts.push({id:job.id,blocked:result.blocked,stop:result.stop});
    return result;
  };
  for(const [index,job] of order.entries()){
    // A local cap may reserve capacity for a later group. Always visit the rest.
    const result=run(job,kept);
    if(!result.blocked){kept.push({job,result});continue}
    const names=new Set([...(result.nearby??[]),...(rank.get(job.id)?.conflicts??[])]);
    // Only blockers of the same scheduling class, never a protected clock or
    // actual object. Roll back the entire trial on any unresolved victim.
    const victims=kept.filter(k=>k.job.priority===job.priority&&k.job.nets.some(n=>names.has(n))).reverse().slice(0,maxVictims);
    let solved=false;
    if(!['stage-budget','geometry'].includes(result.stop)){
      for(let size=1;size<=victims.length&&ripups<maxRipups;size++){
        const rip=victims.slice(0,size),shadow=kept.filter(x=>!rip.includes(x));
        ripups++;
        const evt={net:job.id,displaced:rip.map(k=>k.job.id),restored:true};
        events.push(evt);
        const next=run(job,shadow);
        if(next.blocked){evt.reason=next.blocked;continue}
        shadow.push({job,result:next});
        for(const v of rip){
          const rerouted=run(v.job,shadow);
          if(rerouted.blocked){evt.reason=rerouted.blocked;break}
          shadow.push({job:v.job,result:rerouted});
        }
        if(!evt.reason){kept=shadow;evt.restored=false;solved=true;break}
      }
    }
    if(!solved)failures.push({index,id:job.id,...result});
  }
  const reports=kept.map(({job,result:r})=>({id:job.id,type:job.type,nets:job.nets,bus:job.bus,
    loads:r.loads,checks:r.checks,methods:r.parts.map(p=>p.method??'grid')}));
  const common={reports,completed:kept.length,attempts,...coverageOf(order,attempts,reports,failures),negotiations:events};
  if(failures.length)return {status:'BLOCKED',...common,failures,id:failures[0].id,
    recovery:events.length?'复核占道网络与恢复记录，改变出口或局部布局':'核对出口与层资源，按失败网络 ID 定位'};
  return {status:'JOINT-ONLY',...common,parts:kept.flatMap(k=>k.result.parts),pads:kept.flatMap(k=>k.result.pads)};
}
