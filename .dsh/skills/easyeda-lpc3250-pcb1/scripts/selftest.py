"""Offline proof of reproducibility and failure detection for this board."""
from pathlib import Path
import json,subprocess,sys,tempfile
from pcb1 import audit,check,index,parse,serial,manifest,unpack,resolve

def run():
    core=Path(__file__).with_name('pcb1.py').resolve()
    def cli(*args,expect=0):
        result=subprocess.run([sys.executable,'-I','-B','-c',
            'import runpy,sys;sys.path.insert(0,sys.argv[1]);sys.argv=sys.argv[2:];runpy.run_path(sys.argv[0],run_name="__main__")',
            str(core.parent),str(core),*[str(a)for a in args]],capture_output=True)
        check(result.returncode==expect,'Unexpected exit '+str(result.returncode)+' '+result.stderr.decode('utf8','replace')[:200])
    checks=[]
    def ok(name):checks.append(name)
    manifest();ok('asset_manifest')
    with tempfile.TemporaryDirectory(prefix='lpc3250-proof-') as root:
        w=Path(root);a=w/'one';b=w/'two'
        cli('build','--out',a,'--stages','--atlas')
        cli('build','--out',b,'--stages','--atlas')
        for name in ('PCB1.epcb.source','PCB1.epro2','nets.json','audit.json','PCB1.html','SHA256SUMS.txt'):
            check((a/name).read_bytes()==(b/name).read_bytes(),'生成不稳定 '+name)
        ok('two_equal_builds')
        report=json.loads((a/'audit.json').read_text('utf-8'))
        check(report['project']['all_data_matches'] and report['active']['byte_exact'],'摘要不符')
        ok('source_and_project_exact')
        routes=json.loads((a/'nets.json').read_text('utf-8'))
        g=routes['D6']['graph']
        check(g['tap']==[1,1344,1191.343] and g['tap_degree']==3 and len(g['equidistant_contacts'])==2,'D6 分叉层不对')
        check(routes['D0']['graph']['tap']==[2,1342,1006.0944],'D0 偏心接点丢失')
        check(all(d['graph']['tap_degree']==3 for d in routes.values()if d.get('graph',{}).get('kind')=='支路'),'支路未定位到三度节点')
        ok('branch_layer_and_degree')
        data=(a/'PCB1.epcb.source').read_bytes()
        obj,docs=unpack(a/'PCB1.epro2')
        check(len(docs)==143 and len(index(docs[resolve(docs)])['PAD_NET'])==693,'项目文档数或脚数不同')
        ok('archive_structure')
        cli('build','--out',a,expect=2)
        check(data==(a/'PCB1.epcb.source').read_bytes(),'覆盖保护失败')
        ok('nonempty_output_rejected')
        cli('build','--host',a/'PCB1.epro2','--pcb',resolve(docs)[1],'--out',w/'bad-host',expect=2)
        check(not (w/'bad-host/PCB1.epro2').exists(),'写入非空板')
        ok('populated_host_rejected')
        cli('show','--part','U1.T4');cli('show','--net','D6','--full')
        cli('show','--part','U1.NONEXISTENT',expect=2);ok('queries')
        def fault(label,k,where,change):
            lines=data.decode().splitlines()
            for n,line in enumerate(lines):
                h,q=next(parse(line))
                if h['type']==k and where(h,q):
                    if change is None:lines.pop(n)
                    else:
                        change(q)
                        lines[n]=serial(h)+'||'+serial(q)+('|' if n!=len(lines)-1 else '')
                    break
            else:raise ValueError('找不到测试图元 '+label)
            path=w/'fault.source';path.write_bytes('\r\n'.join(lines).encode())
            r=audit(path)
            check(not r['ok'] and k in r['delta'] and r['delta'][k]['count']>0,'未拦截 '+label)
            if k=='POURED':check(not r['required_geometry_changed'] and r['cache_changed']==['POURED'],'缓存分类错误')
            ok(label)
        anyrow=lambda h,q:True
        fault('line_shift_0.0001mil','LINE',lambda h,v:v['netName']=='D6',lambda q:q.update(startX=q['startX']+.0001))
        fault('missing_l3_segment','LINE',lambda h,q:q['layerId']==16,None)
        fault('clock_disconnected','PAD_NET',lambda h,q:q['padNet']=='SDR_CLK',lambda q:q.update(padNet=''))
        fault('wrong_bga_rotation','COMPONENT',lambda h,q:q['attrs'].get('Design Item ID')=='LPC3250A',lambda q:q.update(angle=-90))
        fault('via_drill_changed','VIA',anyrow,lambda q:q.update(holeDiameter=10))
        fault('missing_teardrop','TEARDROP',anyrow,None)
        fault('tolerance_group_edited','EQLEN_GRP',anyrow,lambda q:q['pads'].pop())
        fault('wrong_3w_class','RULE_SELECTOR',lambda h,q:'D11' in h['id'],lambda q:q.update(ruleKeyValue={}))
        fault('plane_island_changed','LAYER_PHYS',lambda h,q:not q['isKeepIsland'],lambda q:q.update(isKeepIsland=True))
        fault('cache_only_change','POURED',anyrow,lambda q:q.update(pourFill=[]))
    return {'passed':len(checks),'tests':checks,'native_drc':'not_run'}

if __name__=='__main__':print(json.dumps(run(),ensure_ascii=False,indent=2))
