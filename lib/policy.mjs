// Policy classifies findings. It cannot grant editor access or waive a failed physical check.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const read=name=>JSON.parse(readFileSync(new URL('../policy/'+name+'.json',import.meta.url),'utf8'));
export const policy=Object.fromEntries(['rules','priorities','exceptions','recovery'].map(k=>[k,read(k)]));
const lookup=new Map(policy.rules.map(r=>[r.id,r]));
const canonical=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)
  ?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
const hash=x=>createHash('sha256').update(canonical(x)).digest('hex');
const present=v=>typeof v==='string'&&v.trim().length>0;
export function decide(code,stage='routing'){
  if(!['layout','routing','release','offline'].includes(stage))throw Error('未知阶段');
  const row=lookup.get(code)??lookup.get('UNKNOWN');
  if(!row||!policy.priorities[row.priority])throw Error('缺少有效的规则');
  const block=policy.priorities[row.priority].includes(stage);
  return {...row,code,stage,block,continueIndependent:true,next:policy.recovery[row.recovery]};
}

// Tie the exception to placement and model content. Ordinary saved routes do not change placement.
function modelScope(b,detail,modelDigest){
  const {projectId,documentId}=b.target??{};
  if(![projectId,documentId,b.sessionId,b.assembly?.data?.obj].every(present))return;
  const geometry=['Component','Pad','Polyline'].map(k=>b[k]?.map(canonical).sort());
  return {code:'MODEL_ALIGNMENT',stage:'routing',purpose:'test',projectId,documentId,sessionId:b.sessionId,
    fingerprint:hash([geometry,b.stack,b.rules,detail,modelDigest??b.assembly.data.obj,b.assembly.data.fp])};
}
export function classifyQuality(r,b,s={},partial=false){
  const stage=partial?'routing':'release',pending=[],requests=[],blockingIssues=[];
  for(const finding of r.issues){
    const d=decide(finding.code,stage);
    if(d.block)blockingIssues.push(finding);
    else pending.push({...finding,until:'release',next:d.next[0]});
  }
  const missing=[];
  for(const detail of r.missing){
    // Only the specific, reproducible registration failure from pcb_assembly.py.
    const diagnostics=r.assembly?.modelDiagnostics??[];
    const alignment=(!diagnostics.length&&detail==='模型 ValueError 模型和位号无法唯一配准，检查原点、器件顺序和模型缺失')||
      (diagnostics.length===1&&diagnostics[0].code==='MODEL_ORIGIN_UNVERIFIED'&&
        detail==='MODEL_ORIGIN_UNVERIFIED '+diagnostics[0].ref+' '+diagnostics[0].next);
    const scope=partial&&alignment&&modelScope(b,detail,r.assembly?.modelDigest);
    const rule=policy.exceptions.MODEL_ALIGNMENT;
    if(scope&&rule?.stage===stage&&rule.purpose===scope.purpose&&rule.scope==='assembly'){
      const grants=Array.isArray(s.routePermits)?s.routePermits:[];
      const matches=grants.filter(g=>g&&Object.entries(scope).every(([k,v])=>g[k]===v)
        &&present(g.userInstruction)&&present(g.source)&&!g.revoked);
      if(matches.length===1){
        pending.push({...scope,detail,until:'release',source:matches[0].source});
        continue;
      }
      requests.push(scope);
    }
    missing.push(detail);
  }
  // Keep the full list of findings for local repair, never hide a deferred item.
  return {...r,stage,pending,requests,blockingIssues,missing,
    status:blockingIssues.length?'BLOCKED':missing.length?'INCOMPLETE':'OK'};
}
export function recovery(code,detail){
  const rule=decide(code);
  return {code,scope:rule.scope,detail,next:rule.next,continueIndependent:true};
}
