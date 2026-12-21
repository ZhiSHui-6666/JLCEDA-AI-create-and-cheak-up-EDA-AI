#!/usr/bin/env node
// Fixed definitions for per-run summaries. Unknown measurements stay null.
import {readFileSync} from '../lib/workspace.mjs';
import {runMain} from '../lib/eda.mjs';
export function summarize(lines){
  const t={rounds:0,completed:0,activeMs:0,inputTokens:0,cacheReadTokens:0,outputTokens:0,messages:0,usageMissing:0,
    subcalls:0,failedCalls:0,applyCalls:0,applyMs:0,saved:0,questions:0};
  const calls=new Map(),recorded={inputTokens:0,cacheReadTokens:0,outputTokens:0};
  let start;
  for(const raw of lines){
    if(!raw.trim())continue;
    const {type,time,data:d}=JSON.parse(raw);
    if(type==='turn/start'){
      if(start!=null||!Number.isFinite(time))throw Error('轮次时间无效');
      t.rounds++;start=time;
    }else if(type==='turn/end'){
      if(start==null||!Number.isFinite(time)||time<start)throw Error('轮次不匹配');
      t.activeMs+=time-start;start=undefined;t.completed++;
    }else if(type==='assistant/message'){
      t.messages++;
      let incomplete=false;
      for(const k of ['inputTokens','cacheReadTokens','outputTokens']){
        const value=d.usage?.[k];
        if(!Number.isSafeInteger(value)||value<0){incomplete=true;t[k]=null}
        else {recorded[k]+=value;if(t[k]!==null)t[k]+=value}
      }
      if(incomplete)t.usageMissing++;
    }else if(type==='tool/ptc-dispatch-start'){
      calls.set(d.subCallId,time);
    }else if(type==='tool/ptc-dispatch'){
      t.subcalls++;
      if(d.isError)t.failedCalls++;
      if(d.arguments?.questions)t.questions++;
      if(/pcb-commit\.mjs\b[^\n;]*--apply\b/.test(d.arguments?.command??'')){
        t.applyCalls++;
        const delta=time-calls.get(d.subCallId);
        if(!(delta>=0))t.applyMs=null;
        else if(t.applyMs!==null)t.applyMs+=delta;
        if(!d.isError&&d.content?.some(c=>/"status"\s*:\s*"SAVED-RECHECK"/.test(c.text??'')))t.saved++;
      }
      calls.delete(d.subCallId);
    }
  }
  if(!t.messages)t.outputTokens=t.inputTokens=t.cacheReadTokens=null;
  return {...t,recorded,incomplete:!t.rounds||t.rounds!==t.completed||!!calls.size||!!t.usageMissing};
}
export function compareRuns(a,b){
  const valid=v=>Number.isFinite(v)&&v>=0;
  const rates=r=>{
    const rate=(x,n)=>valid(x)&&valid(n)&&n&&x<=n?x/n:null;
    const linked=valid(r.initialRats)&&valid(r.rats)&&r.initialRats>0?(r.initialRats-r.rats)/r.initialRats:null;
    return {completion:rate(r.finished,r.tasks),recovery:rate(r.recovered,r.recoverable),
      falseStop:rate(r.falseStops,r.decisions),linked,quality:r.quality??null,
      manual:r.unnecessaryQuestions??null,waste:r.wastedCalls??null,activeMs:r.activeMs,outputTokens:r.outputTokens};
  };
  const baseline=rates(a),current=rates(b);
  const comparable=!!a.caseId&&a.caseId===b.caseId&&!!a.milestone&&a.milestone===b.milestone&&
    valid(a.initialRats)&&a.initialRats===b.initialRats&&valid(b.rats)&&valid(a.rats)&&b.rats<=a.rats&&
    valid(a.quality)&&valid(b.quality)&&b.quality>=a.quality&&!a.incomplete&&!b.incomplete;
  const savings={};
  for(const k of ['activeMs','outputTokens'])savings[k]=comparable&&valid(a[k])&&a[k]>0&&valid(b[k])?
    (a[k]-b[k])/a[k]:null;
  return {baseline,current,comparable,savings};
}
runMain(import.meta.url,async()=>{
  const [path,before,after]=process.argv.slice(2);
  if(path==='compare'){
    const load=f=>JSON.parse(readFileSync(f,'utf8'));
    console.log(JSON.stringify(compareRuns(load(before),load(after)),null,2));return 0;
  }
  if(!path?.endsWith('.jsonl'))throw Error('请指定本轮已授权的会话 JSONL');
  console.log(JSON.stringify(summarize(readFileSync(path,'utf8').replace(/^\uFEFF/,'').split(/\r?\n/)),null,2));
  return 0;
});
