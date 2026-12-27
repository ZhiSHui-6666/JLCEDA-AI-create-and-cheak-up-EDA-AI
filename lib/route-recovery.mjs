// One shared branch and stage budget. Suggestions only change the order/cost of legal moves.
// The actual outline, masks, via rules, hard reservations, end points and layer set stay fixed.
function alternative(p,pass) {
  const [x,y,l]=p.start,[u,v,m]=p.end;
  const grid=(p.grids??[p.grid]).at(-1);
  const step=Math.min(p.width,p.clearance,grid);
  const [left,top,right,bottom]=p.bounds;
  const span=Math.max(2*step,p.width+p.clearance);
  const horizontal=Math.abs(u-x)>=Math.abs(v-y);
  const side=pass===1?1:-1;
  const shift=side*span*2;
  const clip=(a,lo,hi)=>Math.max(lo,Math.min(hi,a));
  const center=horizontal?clip((y+v)/2+shift,top+span,bottom-span):clip((x+u)/2+shift,left+span,right-span);
  const box=horizontal?[left,Math.max(top,center-span),right,Math.min(bottom,center+span)]:
    [Math.max(left,center-span),top,Math.min(right,center+span),bottom];
  // Never invent another signal layer. A different preference needs a viable via budget.
  const other=p.layers.filter(a=>a!==l&&a!==m);
  const pick=other[pass-1]??other[0];
  const preferLayer=pick!=null&&p.maxVias>=2?pick:(pass===1?m:l);
  const exits=[p.start,p.end].map(([a,b])=>horizontal?[a,center]:[center,b]);
  const fine=Number((step/2).toPrecision(8));
  return {...p,preferLayer,exits,grids:[pass===1?fine:step],
    corridors:[...(p.corridors??[]),{layer:preferLayer,box}]};
}

export function retrySearch(p,run,enabled) {
  if(!enabled)return run(p);
  let result;
  const attempts=[];
  for(let i=0;i<3;i++){
    const q=i===0?p:alternative(p,i);
    result=run({...q,reserveRetry:i<2});
    attempts.push({strategy:['planned','fine-offset','opposite-channel'][i],
      preferred:q.preferLayer,grids:q.grids??[q.grid],stop:result.stop,
      cached:result.cached===true,searched:!!result.trials?.length,expanded:result.expanded,reason:result.reason});
    // A previously successful later strategy may still be cached after the budget
    // has run out. Look it up without issuing another search.
    if(result.status==='PREVIEW'||!result.cached&&result.stop!=='retry'||
       !/搜索上限|时间预算|给定网格/.test(result.reason??''))break;
  }
  return {...result,strategies:attempts};
}
