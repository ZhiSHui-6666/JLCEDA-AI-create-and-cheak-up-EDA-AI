import {readFileSync} from './workspace.mjs';
const root=new URL('../.dsh/knowledge/',import.meta.url);
export const readData=path=>JSON.parse(readFileSync(new URL(path,root),'utf8'));
export const copperData=name=>readData('copper/'+name+'.json');

export function inferRole(name){
  const n=String(name).toUpperCase();
  if(/^NET_[A-Z0-9_]+$/.test(n))return 'unknown';
  if(/(?:^|[_/.-])(?:SW|LX|PH|PHASE)\d*(?:$|[_/.-])/.test(n))return 'switch';
  if(/VREF|VOSNS|VSENSE|REFIN|SENSE|(?:^|[_/.-])(?:V?FB|COMP)\d*(?:$|[_/.-])/.test(n))return 'sensitive';
  if(/GND|^VSS\d*$|^0V$/.test(n))return 'reference';
  if(/(?:^|[_/.-])(?:[ADP]?V(?:DD|CC|TT|BAT|IN|OUT|BUS|PP|CORE)|[+]?\d+(?:\.\d+)?V(?:\d+)?(?:$|[_/.-]))/.test(n))return 'power';
  return 'unknown';
}
export function findCases(query='',role,limit=3,filter={}){
  const db=copperData('cases'), terms=query.toLowerCase().split(/\s+/).filter(Boolean);
  const rows=db.cases.filter(r=>(filter.layers==null||r.layers===+filter.layers)&&
    (filter.layer==null||r.layer===+filter.layer)&&(!role||r.hint===role)&&terms.every(q=>
    [r.id,r.module,r.net,r.hint].join(' ').toLowerCase().includes(q)));
  // One definition per module first. Do not let a single dense board dominate.
  const unique=new Map();
  for(const row of rows)if(!unique.has(row.source))unique.set(row.source,row);
  return {evidence:db.evidence,matches:rows.length,modules:unique.size,
    items:[...new Set([...unique.values(),...rows])].slice(0,limit),next:rows.length?undefined:'无命中，按手册和 rules 规划，无需读取原工程'};
}
