// Kept self-contained for execution in the installed editor's CLI context.
export async function ratlines(pcb) {
  const items=[], seen=new Set(), cursors=new Set();
  let cursor,total;
  for(;;){
    const page=await pcb.getRatlines({cursor,limit:200});
    if(!Array.isArray(page?.items)||typeof page.hasMore!=='boolean') throw Error('飞线分页缺测');
    if(page.total!==undefined){
      if(!Number.isInteger(page.total)||page.total<0||(total!==undefined&&total!==page.total)) throw Error('飞线数量变化');
      total=page.total;
    }
    for(const item of page.items){
      if(!item?.primitiveId||!item.net||seen.has(item.primitiveId)) throw Error('飞线条目缺测或重复');
      seen.add(item.primitiveId);items.push(item);
    }
    if(!page.hasMore) break;
    cursor=page.nextCursor;
    if(!cursor||cursors.has(cursor)||!page.items.length) throw Error('飞线游标无效');
    cursors.add(cursor);
  }
  if(total!==undefined&&total!==items.length) throw Error('飞线总数不符');
  return {items,total:items.length,hasMore:false};
}

export function drcSummary(drc){
  if(!['passed','failed'].includes(drc?.state)||drc.failedItems!==0||
      !Number.isInteger(drc.totalCount)||!Array.isArray(drc.groups)) throw Error('PCB DRC 缺测或未完成');
  const counts={clearance:0,connection:0,other:0,det:[]};
  for(const g of drc.groups){
    if(!Number.isInteger(g.count)||g.count<0) throw Error('DRC 分组计数无效');
    const key=g.name==='Clearance Error'?'clearance':g.name==='Connection Error'?'connection':'other';
    counts[key]+=g.count;
    if(g.count) counts.det.push(g.name+':'+g.count);
  }
  if(counts.clearance+counts.connection+counts.other!==drc.totalCount||
    (drc.state==='failed'&&!drc.totalCount)) throw Error('DRC 明细与总数不符');
  return counts;
}
