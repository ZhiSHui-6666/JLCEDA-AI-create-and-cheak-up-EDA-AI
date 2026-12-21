// All limits come from the project and its fabricator, including tolerances.
export function checkPhysical(stack,spec,multi,issues,missing){
  if(!multi&&!spec)return;
  const rows=stack?.layers;
  const factor=({mil:.0254,mm:1,um:.001})[stack?.unit];
  const positive=n=>Number.isFinite(n)&&n>0;
  if(!Array.isArray(rows)||!factor||!positive(stack?.totalThickness)){
    missing.push('实测叠层单位、厚度或层明细缺测');return;
  }
  const copper=rows.filter(r=>r?.kind==='copper'),die=rows.filter(r=>r?.kind==='dielectric');
  const round=n=>Number(n.toFixed(6));
  const measured={totalMm:round(stack.totalThickness*factor),order:copper.map(r=>r.layerId),
    copperUm:copper.map(r=>round(r.thickness*factor*1000)),dielectricMm:die.map(r=>round(r.thickness*factor))};
  if([...copper,...die].some(r=>!positive(r.thickness))||rows.some(r=>!Number.isFinite(r?.thickness)||r.thickness<0))
    missing.push('叠层中铜厚或介质厚度缺测');
  const sequence=rows.filter(r=>['copper','dielectric'].includes(r?.kind)).map(r=>r.kind[0]).join('');
  if(!/^c(d+c)+$/.test(sequence)||measured.order[0]!==1||measured.order.at(-1)!==2)
    issues.push('叠层顺序异常，需从顶到底列出铜及层间介质');
  if(!spec||typeof spec.evidence!=='string'||!spec.evidence.trim()||
    ![spec.toleranceMm,spec.foilToleranceUm,spec.dielectricToleranceMm].every(v=>Number.isFinite(v)&&v>=0)||
    !positive(spec.totalMm)||!['order','copperUm','dielectricMm'].every(k=>Array.isArray(spec[k])&&
      spec[k].length===measured[k].length&&spec[k].every(positive))){
    missing.push('补 physicalSpec 板厂叠层、板厚、逐层铜厚、介质、公差和依据');return measured;
  }
  if(String(spec.order)!==String(measured.order))issues.push('铜层顺序与 physicalSpec 不一致');
  if(Math.abs(spec.totalMm-measured.totalMm)>spec.toleranceMm+1e-7)issues.push('总板厚偏差 '+measured.totalMm+' mm');
  for(const [key,tol] of [['copperUm','foilToleranceUm'],['dielectricMm','dielectricToleranceMm']])
    measured[key].forEach((v,i)=>{if(Math.abs(v-spec[key][i])>spec[tol]+1e-7)
      issues.push(key+' 第 '+(i+1)+' 项实测 '+v+'，目标 '+spec[key][i])});
  const sum=rows.reduce((n,r)=>n+(r?.thickness??0),0)*factor;
  if(Math.abs(measured.totalMm-sum)>spec.toleranceMm+1e-6)issues.push('叠层合计与总厚度不符，复核板厚口径');
  return measured;
}
