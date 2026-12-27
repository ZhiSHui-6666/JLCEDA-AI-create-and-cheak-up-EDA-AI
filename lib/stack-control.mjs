import {isDeepStrictEqual as equal} from 'node:util';
import {currentGoal,digest} from './stack-goal.mjs';
import {readLayerFacts,inspectLayers} from './pcb-layers.mjs';
import {checkPhysical} from './pcb-physical.mjs';
import {guardStage} from './task.mjs';
import {journal} from './project-flow.mjs';

// Executed inside the identity-checked invocation. The inventory is repeated immediately before a write.
async function inventory(eda,collect){
  const b=await collect(eda);
  b.Via=(await eda.pcb_PrimitiveVia.getAll()).map(v=>v.getState_PrimitiveId());
  return b;
}
const read='('+inventory.toString()+')(eda,('+readLayerFacts.toString()+'))';
export const factsCode='return await '+read+';';
export const stackCode='const b=await '+read+';\n'+
  'const a=__CLI__.args;if(JSON.stringify(b)!==a.before)return {changed:true};\n'+
  'const ok=a.op==="editor"?await eda.pcb_Layer.setTheNumberOfCopperLayers(a.value):'+
  'a.op==="physical"?await eda.pcb_Layer.overwriteCurrentPhysicalStackingConfiguration(a.value):'+
  'await eda.pcb_Drc.overwriteCurrentRuleConfiguration(a.value);return {accepted:ok===true};';
const permits=new WeakMap();
export function checkStackCall(input,scope){
  const p=permits.get(input.args);permits.delete(input.args);
  if(!p||!equal(p.scope,scope)||!equal(p.args,input.args)||scope.target.kind!=='pcb')
    throw Error('SCOPE-BLOCKED 层属性仅由 stack-control 核对后执行');
  guardStage(scope,'placement');
}
export function stackSteps(b,g,job){
  const n=g.selected,spec=job.physicalSpec,errors=[],todo=[];
  if(!Number.isInteger(b.copperCount)||b.layerErrors?.length||!b.stack?.layers||!b.rules?.config||
     !['Line','Via','Pour','Poured','Arc','Fill','Polyline','Pad','layerList'].every(k=>Array.isArray(b[k])))
    return {errors:['先补齐现场铜层、图元、叠层和规则快照'],todo};
  if(b.copperCount>n)errors.push('降层涉及已有铜层，先评估迁移并在客户端核对');
  if(b.copperCount<n)todo.push('editor');
  const active=b.layerList.filter(l=>['SIGNAL','PLANE'].includes(l.type)&&[1,2].includes(l.layerStatus)).map(l=>l.id);
  if(b.copperCount===n&&(new Set(active).size!==n||!active.includes(1)||!active.includes(2)))
    errors.push('启用层清单与目标冲突，核对图层管理器');
  if(n>2||spec){
    if(!Array.isArray(spec?.order)||spec.order.length!==n||new Set(spec.order).size!==n||
      spec.order[0]!==1||spec.order.at(-1)!==2||!spec.evidence?.trim()||
      !Array.isArray(spec.copperUm)||spec.copperUm.length!==n||!Array.isArray(spec.dielectricMm)||
      spec.dielectricMm.length<n-1||![spec.totalMm,...spec.copperUm,...spec.dielectricMm].every(v=>Number.isFinite(v)&&v>0)||
      ![spec.toleranceMm,spec.foilToleranceUm,spec.dielectricToleranceMm].every(v=>Number.isFinite(v)&&v>=0))
      errors.push('需要目标层数对应的板厂 physicalSpec');
    if(b.copperCount===n&&spec?.order?.some(id=>!active.includes(id)))errors.push('实际启用铜层与目标层号不符');
    const issues=[],missing=[];
    checkPhysical(b.stack,spec,true,issues,missing);
    if(issues.length||missing.length)todo.push('physical');
  }else if(b.stack.layers.filter(l=>l.kind==='copper').length!==n)errors.push('物理层数异常，补 physicalSpec');
  if(!g.rule||g.rule.layers!==n)errors.push('缺同层板厂规则样本，先登记 fabricator');
  else if(digest(b.rules.config)!==g.rule.hash)todo.push('rules');
  return {errors,todo};
}
const help={editor:'图层管理器核对启用铜层',physical:'物理叠层设置中加载板厂方案，核对层序、铜厚、介质和板厚',rules:'设计规则中载入同层板厂配置'};
export async function configureStack(cli,store,job,apply=false){
  const scope=store.status(),t=scope?.target,g=currentGoal(store);
  if(!g||t.sessionId!==cli.session.sessionId)throw Error('先在当前 PCB 登记层数目标');
  guardStage(scope,'placement');
  const readback=async()=>{
    await cli.requireDocument('pcb',t);
    const b=await cli.exec(factsCode,90000);
    await cli.requireDocument('pcb',t);
    if(!equal(scope,store.status())||!equal(g,currentGoal(store)))throw Error('SCOPE-BLOCKED 回读期间目标变化');
    return b;
  };
  return journal(store,'Projects/'+scope.name+'/stack-change-'+t.documentId+'.json',async(last,save)=>{
    let b=await readback();
    const history=last?.history??[];
    if(last&&!equal(last.key,g.key))throw Error('SCOPE-BLOCKED 变更回执不属于本板');
    for(let i=0;i<4;i++){
      const {errors,todo}=stackSteps(b,g,job),op=todo[0];
      const report=inspectLayers({...b,target:t},{...job,layers:g.selected},{partial:true,goal:g});
      const result={target:t,selected:g.selected,counts:report.counts,errors,todo,op,history,
        next:op?help[op]+'，运行同一命令只读复核后续做':'复核叠层决策及回流计划'};
      if(last?.pending){
        if(errors.length||todo.includes(last.pending))return {...result,status:'RECOVER',next:help[last.pending]+'，上次尚未确认，勿重发'};
        save({key:g.key,history,pending:null});last=null;
      }
      if(errors.length)return {...result,status:'INCOMPLETE'};
      if(!op)return {...result,status:report.status,issues:report.issues,missing:report.missing};
      if(!apply)return {...result,status:'PREVIEW'};
      if(job.layers!==g.selected||!['new','existing'].includes(job.scope)||
        job.scope==='existing'&&!job.changeAuthorization?.trim()||
        ['Line','Arc','Via','Pour','Poured','Fill'].some(k=>b[k].length)||
        b.Polyline.some(p=>p.Layer===1||p.Layer===2||p.Layer>=15&&p.Layer<=44))
        return {...result,status:'PROTECTED',next:'核对同板层数与授权，已有线孔或铜区需先评估迁移'};
      const value=op==='editor'?g.selected:op==='physical'?job.physicalStackingConfiguration:job.ruleConfiguration;
      if(op==='editor'&&todo.includes('physical')&&!job.physicalStackingConfiguration)
        return {...result,status:'NEED_INPUT',next:'需客户端原生物理配置，保留当前层数并先离线比较'};
      if(!value||op==='rules'&&digest(value)!==g.rule.hash)return {...result,status:'NEED_INPUT'};
      const args={op,value,before:JSON.stringify(b)};
      const entry={op,before:digest(b),requested:digest(value),at:new Date().toISOString()};
      history.push(entry);save({key:g.key,pending:op,history});
      permits.set(args,{scope,args:structuredClone(args)});
      try{entry.reply=await cli.exec(stackCode,120000,args)}catch{entry.reply={unknown:true}}
      b=await readback();entry.after=digest(b);
      const after=stackSteps(b,g,job);
      const pending=after.errors.length||after.todo.includes(op)?op:null;
      save({key:g.key,pending,history});
      if(pending||entry.reply?.accepted!==true)return {...result,...after,status:'RECOVER',
        counts:inspectLayers({...b,target:t},job,{partial:true,goal:g}).counts};
    }
  });
}
