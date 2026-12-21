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

// checkDetailed.groups can count failing groups instead of individual violations.
// Retain all evidence, but never certify a mismatch or hide it as zero.
export function drcReport(raw,strict=drcSummary,board){
  const rows=Array.isArray(raw?.violations)?raw.violations:null;
  const grouped=Array.isArray(raw?.groups)?raw.groups.reduce((n,g)=>n+g.count,0):null;
  const spaces=(rows??[]).filter(v=>v.errorType==='Safe Spacing');
  const plane=spaces.filter(v=>[v.obj1Type,v.obj2Type].includes('Plane Zone'));
  const planeSpacing={rows:plane.length,sites:[...new Set(plane.map(v=>v.obj1Type==='Plane Zone'?v.obj2:v.obj1).filter(Boolean))],
    layers:[...new Set(plane.flatMap(v=>v.layerIds??[]).filter(l=>l!==12))]};
  const facts={planeSpacing,state:raw?.state,totalCount:raw?.totalCount,failedItems:raw?.failedItems,
    detailCount:rows?.length??null,groupCount:grouped};
  try{
    const counts=strict(raw);
    if((!rows&&raw.totalCount>0)||(rows&&rows.length!==raw.totalCount)||(raw.state==='passed'&&raw.totalCount))
      throw Error('DRC 状态、违规明细与总数不符');
    return {...facts,...counts,missing:[]};
  }catch(e){
    const summary={clearance:0,connection:0,other:0};
    for(const v of rows??[]){
      const name=v?.errorType;
      summary[name==='No Connection'?'connection':name==='Safe Spacing'?'clearance':'other']++;
    }
    // A known client groups unconnected pin rows by net. Resolve this
    // only with an exact independent ratline/net and object match.
    if(board&&e.message==='DRC 明细与总数不符'&&raw?.state==='failed'&&raw.failedItems===0&&
       rows?.length===raw.totalCount&&summary.connection===rows.length&&summary.connection>0&&
       grouped>0&&grouped<rows.length&&raw.groups.every(g=>g.count===0||g.name==='Connection Error')&&
       board.rats?.hasMore===false&&Array.isArray(board.rats.items)&&board.rats.total===board.rats.items.length){
      const ids=new Map(['Pad','Line','Via','Arc'].flatMap(k=>(board[k]??[]).map(p=>[p.id,p.Net])));
      const nets=new Set(rows.map(row=>ids.get(row.obj1)));
      const rats=new Set(board.rats.items.map(v=>v.net));
      if(nets.size===grouped&&nets.size===rats.size&&[...nets].every(n=>n&&rats.has(n)))
        return {...facts,...summary,det:['Connection Error 按网络分组 '+grouped],missing:[],grouping:'net'};
    }
    return {...facts,...summary,det:[],missing:[e.message]};
  }
}
