"""Reconstruct the LPC3250 PCB1 board from typed design tables, stdlib only."""
from __future__ import annotations
import argparse, collections, csv, hashlib, json, math, pathlib, re, sys, zipfile
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
A=ROOT/'assets'
LAYERS={1:'L1 TOP',15:'L2 GND02',16:'L3 PWR03',2:'L4 BOTTOM'}
POWER={'GND','DP3V3','DP1V2','DP1V2_PLL'}

def check(condition,message):
    if not condition:
        raise ValueError(message)

def serial(v):
    return json.dumps(v,ensure_ascii=False,separators=(',',':'),allow_nan=False)

def sha(b):
    return hashlib.sha256(b).hexdigest()

def digest(v):
    return sha(json.dumps(v,ensure_ascii=False,separators=(',',':'),sort_keys=True).encode())

def save(path,doc):
    path.write_text(json.dumps(doc,ensure_ascii=False,indent=2)+'\n',encoding='utf8')

def asset(name):
    return json.loads((A/(name+'.json')).read_text('utf-8-sig'))

def table(name):
    with (A/(name+'.csv')).open(encoding='utf-8-sig',newline='') as f:
        return list(csv.DictReader(f))

def manifest():
    paths=(ROOT/'assets.sha256').read_text('utf8').splitlines()
    for line in paths:
        key,rel=line.split('  ',1)
        check(sha((ROOT/rel).read_bytes())==key,'资源校验失败 '+rel)
    return len(paths)

def parse(data):
    for n,line in enumerate(data.splitlines(),1):
        if not line.strip():continue
        head,sep,body=line.partition('||')
        check(sep,'未知记录行 '+str(n))
        h=json.loads(head)
        yield h,(json.loads(body.rstrip('|')) if body.rstrip('|') else None)

def index(data):
    out={}
    for h,v in parse(data):
        r=out.setdefault(h['type'],{})
        if v is None:
            r.pop(h.get('id'),None)
        else:
            r[h.get('id')]=v
    return {k:v for k,v in out.items() if v}

def kind(src):
    h,b=next(parse(src))
    check(h['type']=='DOCHEAD','缺少 DOCHEAD')
    return b['docType'],b['uuid']

def unpack(path):
    with zipfile.ZipFile(path) as z:
        check(z.testzip() is None,'工程 ZIP 校验失败')
        names=[s for s in z.namelist() if s.endswith('.epru')]
        check(len(names)==1,'应有唯一 epru')
        raw=z.read(names[0]).decode('utf8')
    docs=re.split(r'(?m)(?=^\{"type":"DOCHEAD")',raw)
    sheets={}
    for s in docs:
        if not s.strip():continue
        k=kind(s)
        check(k not in sheets,'重复文档 '+str(k))
        sheets[k]=s
    check(''.join(sheets.values())==raw,'文档边界异常')
    return names[0],sheets

def resolve(docs,pcb=None):
    keys=[k for k in docs if k[0]=='PCB' and (pcb is None or k[1]==pcb)]
    check(len(keys)==1,'请用 --pcb 指定唯一目标 UUID。可选板页 '+str([k[1]for k in docs if k[0]=='PCB']))
    return keys[0]

def packed_row(k,t,i,f,b):
    h={'type':k}
    if t is not None:h['ticket']=t
    if i is not None:h['id']=i
    if f is not None:h['firstTicket']=f
    return serial(h)+'||'+('' if b is None else serial(b))+'|'

def build_rows():
    """Convert dimensions, net endpoints, drills and copper controls into native objects."""
    slots={}
    def put(seq,k,i,v):
        seq=int(seq)
        check(seq not in slots,'重复序号 '+str(seq))
        slots[seq]=(k,i,v)
    put(0,'DOCHEAD',None,asset('container')['source'])
    for name in ['mechanical','stack','constraints','options','copper','contours']:
        for k,items in asset(name).items():
            for seq,i,v in items:
                put(seq,k,i,v)
    ids={};links=asset('links')
    for x in table('placement'):
        ref=x['ref'];key=x['component_id'];attrs,pins=links[ref]
        check(ref not in ids,'重号 '+ref)
        ids[ref]=key
        put(x['sequence'],'COMPONENT',key,dict(partitionId='',groupId=0,layerId=int(x['layer']),
            x=json.loads(x['x_mil']),y=json.loads(x['y_mil']),angle=json.loads(x['angle_deg']),
            attrs=attrs,locked=False,zIndex=-1,specialColor=None,pinSwapInfo=pins,footprintPrimitives=True))
    for x in table('labels'):
        put(x['sequence'],'ATTR',x['id'],dict(partitionId='',groupID=0,parentId=ids[x['ref']],
            layerId=int(x['layer']),x=json.loads(x['x_mil']),y=json.loads(x['y_mil']),
            key=x['key'],value=x['value'],keyVisible=False,valueVisible=False,fontFamily='default',
            fontSize=json.loads(x['size']),strokeWidth=json.loads(x['stroke']),bold=0,italic=0,
            origin='LEFT_BOTTOM',angle=json.loads(x['angle_deg']),reverse=False,expansion=0,mirror=False,
            locked=False,zIndex=int(x['zIndex']),specialColor=None))
    for x in table('pins'):
        key=serial(['PAD_NET',ids[x['ref']],x['pin'],x['local_id']])
        put(x['sequence'],'PAD_NET',key,dict(partitionId='',padNet=x['net'],padLen=0,
            propagationDelay=None,attrsMap={}))
    for x in table('segments'):
        put(x['sequence'],'LINE',x['id'],dict(partitionId='',groupId=0,netName=x['net'],
            layerId=int(x['layer']),startX=json.loads(x['x1']),startY=json.loads(x['y1']),
            endX=json.loads(x['x2']),endY=json.loads(x['y2']),width=json.loads(x['width']),
            locked=False,zIndex=-1))
    for x in table('holes'):
        put(x['sequence'],'VIA',x['id'],dict(partitionId='',groupId=0,netName=x['net'],
            ruleName='',centerX=json.loads(x['x_mil']),centerY=json.loads(x['y_mil']),
            holeDiameter=json.loads(x['drill']),viaDiameter=json.loads(x['diameter']),viaType='NORMAL',
            topSolderExpansion=None,bottomSolderExpansion=None,locked=False,unusedInnerLayers=[],propagationDelay=0))
    for x in table('teardrops'):
        put(x['sequence'],'TEARDROP',x['id'],dict(partitionId='',netName=x['net'],layerId=int(x['layer']),
            path=json.loads(x['path']),groupId=0,refs=json.loads(x['references']),locked=False))
    groups={}
    for x in table('pairs'):
        gid=x['group_id']
        g=groups.setdefault((x['sequence'],gid),dict(name=x['group_name'],sort=gid,pads=[]))
        g['pads'].append([x['first'],x['second']])
    for (seq,gid),g in groups.items():
        put(seq,'EQLEN_GRP',gid,g)
    check(set(slots)==set(range(9015)),'图元序列缺失')
    return [slots[q]for q in range(len(slots))]

def active(rows,omit=(),dochead=None):
    out=[]
    for seq,(k,i,b) in enumerate(rows):
        if k in omit:continue
        if k=='DOCHEAD' and dochead is not None:b=dochead
        out.append(packed_row(k,seq or None,i,None,b))
    return '\r\n'.join(out).removesuffix('|').encode('utf8')

def exported(rows):
    # Live canvas and export do not serialize copper caches identically.
    fields=asset('export-fields');rows_out=[]
    for seq,t,f in asset('export-order'):
        if seq<0:
            k,i,b=fields['extra'][-1-seq]
        else:
            k,i,b=rows[seq]
            b=fields['fields'].get(str(seq),b)
        rows_out.append(packed_row(k,t,i,f,b))
    return '\n'.join(rows_out)+'\n'

def circuit():
    parts=[]
    for doc in asset('circuit'):
        check(doc[0][0]=='DOCHEAD' and doc[0][-1]['docType']!='PCB','电路资料中不应有 PCB')
        parts.append(''.join(packed_row(*row)+'\n' for row in doc))
    check(len(parts)==142,'原理图和器件库资料不完整')
    parts[-1]=parts[-1].removesuffix('|\n')
    return parts

def archive(path,board):
    container=asset('container')
    docs=circuit();docs.insert(container['section_index'],board)
    content=''.join(docs).encode()
    check(sha(content)==asset('baseline')['all_export_sanitized_sha256'],'工程数据摘要错误')
    with zipfile.ZipFile(path,'x') as z:
        for name,buf in [('project2.json',json.dumps(container['manifest'],ensure_ascii=False,indent=2).encode()),(container['filename'],content)]:
            info=zipfile.ZipInfo(name,(2026,12,15,0,0,0))
            info.create_system=0
            z.writestr(info,buf,compress_type=zipfile.ZIP_DEFLATED,compresslevel=6)
    with zipfile.ZipFile(path)as z:check(z.testzip() is None,'回读 CRC 失败')


def net_map(idx):
    ref={v['parentId']:v['value'] for v in idx['ATTR'].values() if v['key']=='Designator'}
    check(len(ref)==len(set(ref.values()))==len(idx['COMPONENT']),'器件位号异常')
    result={}
    for key,val in idx['PAD_NET'].items():
        _,parent,num,local=json.loads(key)
        pin=(ref[parent],num)
        check(pin not in result,'重脚 '+str(pin))
        result[pin]=val['padNet']
    return result

def bindings(x):
    per=collections.defaultdict(dict)
    for a in x['ATTR'].values():
        per[a['parentId']][a['key']]=a['value']
    return {v['Designator']:(v['Device'],v['Footprint'],x['COMPONENT'][k]['attrs']) for k,v in per.items()}

def compare_map(a,b,title):
    errors=[(str(key),str(a.get(key))[:96],str(b.get(key))[:96]) for key in sorted(a.keys()|b.keys()) if key not in a or key not in b or a[key]!=b[key]]
    check(not errors,title+' 差异 '+str(len(errors))+' '+str(errors[:4]))

def normalized(doc):
    first,br,tail=doc.partition('\n')
    h,b=next(parse(first))
    b.pop('user',None)
    return serial(h)+'||'+serial(b)+'|'+br+tail

def libraries(docs,x):
    """Recompute all pad centers, dimensions, layers and pin IDs from the linked library."""
    pads={};lib={};max_delta=0.0
    for a in x['ATTR'].values():
        if a['key']=='Footprint':pads[a['parentId']]=a['value']
    labels={v['parentId']:v['value'] for v in x['ATTR'].values() if v['key']=='Designator'}
    pin_data={(r['ref'],r['pin']):r for r in table('pins')}
    for key,p in x['PAD_NET'].items():
        _,c,num,local=json.loads(key);ref=labels[c];fid=pads[c]
        if fid not in lib:lib[fid]=index(docs['FOOTPRINT',fid])['PAD']
        o=lib[fid][local];b=x['COMPONENT'][c];r=pin_data[ref,num]
        check(o['num']==num and local==r['local_id'],'脚号错位 '+ref+' '+num)
        side=1 if b['layerId']==1 else -1
        t=math.radians(b['angle'])
        xp=b['x']+o['centerX']*math.cos(t)-side*o['centerY']*math.sin(t)
        yp=b['y']+o['centerX']*math.sin(t)+side*o['centerY']*math.cos(t)
        delta=math.hypot(xp-float(r['x_mil']),yp-float(r['y_mil']))
        max_delta=max(delta,max_delta)
        check(delta<1e-7,'焊盘位置偏差 '+ref+'.'+num+' '+str(delta))
        sh=o['defaultPad']
        shape=(12 if o['layerId']==12 else b['layerId'],sh['padType'],sh['width'],sh['height'],(o['hole']or{}).get('width',0),b['angle']+side*o['padAngle'])
        target=(int(r['layer']),r['shape'],float(r['width']),float(r['height']),float(r['drill']),float(r['pad_angle']))
        check(shape==target,'焊盘形状、面别或角度变化 '+ref+'.'+num)
    check(len(lib)==13 and sum(len(lib[f])for f in pads.values())==693,'封装库变化')
    for ref,(device,foot,_)in bindings(x).items():
        check(('DEVICE',device)in docs,ref+' 器件库关联缺失')
    return {'footprints':len(lib),'pads':len(x['PAD_NET']),'max_center_error_mil':max_delta}

def summarize(x):
    pins=net_map(x);count=collections.Counter
    compare_map({(a['ref'],a['pin']):a['net']for a in table('pins')},pins,'网表')
    lines=x['LINE'].values();vias=x['VIA'].values()
    layers=count(o['layerId']for o in lines)
    inner=count(o['netName'] for o in lines if o['layerId']==16)
    check(layers=={1:2415,2:3909,16:102},'层走线缺失 '+str(layers))
    check(inner=={'GND':76,'DP3V3':12,'DP1V2_PLL':13,'DP1V2':1},'内层网络异常')
    check(len(vias)==395 and all((v['holeDiameter'],v['viaDiameter'])==(8,16)for v in vias),'孔径或数量')
    group_counts={}
    for g in x['EQLEN_GRP'].values():
        for a,b in g['pads']:
            net=pins[tuple(a.split(':'))]
            check(net and net==pins[tuple(b.split(':'))],g['name']+' 非同网端点 '+a+' '+b)
        group_counts[g['name']]=len(g['pads'])
    check(group_counts=={'ADDR':21,'D0-D7':9,'D8-D15':9,'2-ADDR':22,'2-D0-D7':8,'2-D8-D15':8},'焊盘对组变化')
    check(pins['U1','T4']==pins['U16','38']=='SDR_CLK' and not pins['U1','T3'],'SDR_CLK 与练习网表冲突')
    check(pins['RP5','6']==pins['RP5','7']=='DP3V3','RP5 连通变化')
    outline=next(iter(x['POLY'].values()))['path']
    pts=[outline[:2]];j=2
    while j<len(outline):
        if outline[j]=='L':j+=1
        elif outline[j]=='ARC':j+=2
        pts.append(outline[j:j+2]);j+=2
    dims=[round((max(q)-min(q))*.0254,4) for q in zip(*pts)]
    check(dims==[70,45],'外形尺寸变化')
    return dict(parts_by_side=dict(count(o['layerId'] for o in x['COMPONENT'].values())),pad_nets=len(pins),
        no_net=count(pins.values())[''],named_nets=len(set(pins.values())-{''}),lines_by_layer=dict(layers),
        inner_nets=dict(inner),vias=len(vias),teardrops=len(x['TEARDROP']),groups=group_counts,
        dimensions_mm=dims,mounting_holes=len(x['PAD']),physical_stack=len(x['LAYER_PHYS']),
        zone_defs=len(x['POUR']),regions=len(x['REGION']),solid_fills=len(x['FILL']))

def differences(x,mode):
    targets=asset('baseline')[mode];diff={}
    for k in sorted((set(x)|set(targets))-{'DOCHEAD'}):
        items=x.get(k,{})
        if targets.get(k,{}).get('hash')!=digest(sorted(items.items(),key=lambda a:str(a[0]))):
            diff[k]={'expected':targets.get(k,{}).get('n',0),'observed':len(items)}
    if diff:
        r=build_rows();good=index(exported(r)if mode=='archive'else active(r).decode())
        for k,details in diff.items():
            a,b=good.get(k,{}),x.get(k,{})
            ids=set(a)|set(b)
            bad=[i for i in sorted(ids,key=str) if a.get(i)!=b.get(i)]
            details['count']=len(bad)
            details['first']=[dict(id=i,fields=[f for f in set(a.get(i,{}))|set(b.get(i,{})) if a.get(i,{}).get(f)!=b.get(i,{}).get(f)])for i in bad[:3]]
    return diff

def audit(path,pcb=None):
    report={'artifact':path.name,'sha256':sha(path.read_bytes()),'native_drc':'not_run','hardware_test':'not_run'}
    gold=asset('baseline')
    if zipfile.is_zipfile(path):
        _,docs=unpack(path);key=resolve(docs,pcb)
        blob=docs[key];x=index(blob);mode='archive'
        report['pcb_id']=key[1]
        report['pcb_section_matches']=sha(normalized(blob).encode())==gold['pcb_export_sanitized_sha256']
        report['all_data_matches']=sha(''.join(map(normalized,docs.values())).encode())==gold['all_export_sanitized_sha256']
        report['pages_match']={k:('SCH_PAGE',k)in docs and sha(normalized(docs['SCH_PAGE',k]).encode())==s for k,s in gold['pages'].items()}
        report['page_count']=sum(k=='SCH_PAGE' for k,u in docs)
        report['pcb_count']=sum(k=='PCB' for k,u in docs)
        report['pcb_section_sha256']=sha(normalized(blob).encode())
    else:
        blob=path.read_bytes().decode('utf-8-sig');x=index(blob);mode='source'
        check(kind(blob)[0]=='PCB','请输入活动 PCB 源码或 epro2')
        report['pcb_id']=kind(blob)[1];report['byte_exact']=report['sha256']==gold['active_sha256']
    report['types_tested']=len(gold[mode]);report['delta']=differences(x,mode)
    report['format']=mode
    report['required_geometry_changed']=sorted(set(report['delta'])&set(
        'LINE VIA COMPONENT ATTR PAD_NET POLY LAYER_PHYS PAD EQLEN_GRP TEARDROP POUR REGION FILL STRING DIMENSION NET'.split()))
    report['cache_changed']=sorted(set(report['delta'])&{'LAYER_FILL','POURED'})
    report['ok']=not report['delta']
    try:
        report.update(summarize(x))
        if mode=='archive':
            report.update(libraries(docs,x))
            libs={u:digest({k:m for k,m in index(doc).items() if k!='DOCHEAD'}) for (t,u),doc in docs.items() if t in ('FOOTPRINT','DEVICE','SYMBOL')}
            compare_map(gold['lib_digests'],libs,'元件库内容')
            report['library_docs']=len(libs)
            check(report['page_count']==6 and all(report['pages_match'].values()),'原理图变动')
    except (ValueError,KeyError,TypeError)as exc:
        report.update(ok=False,reason=str(exc))
    return report

def match_host(path,pcb,rows,outfile):
    """Only splice the verified unused PCB1 of this exact six-sheet exercise, into a new archive."""
    original_hash=sha(path.read_bytes())
    name,docs=unpack(path);key=resolve(docs,pcb);x=index(docs[key])
    check(key[1]==rows[0][2]['uuid'] and x['META']=={'META':asset('container')['board']},'目标非这份练习工程的 PCB1，改用独立生成')
    check(not set(x).intersection('LINE VIA TEARDROP POUR POLY PAD FILL REGION STRING DIMENSION EQLEN_GRP'.split()),'目标板已有图元，保留原件，改用独立生成')
    gold=index(active(rows).decode())
    compare_map(net_map(gold),net_map(x),'目标脚网')
    compare_map(bindings(gold),bindings(x),'目标库关联')
    context={kind(s):s for s in circuit()}
    check(set(k for k in docs if k[0]!='PCB')==set(context),'非板页文档集合不同')
    for k,s in context.items():
        check(normalized(docs[k])==s,'目标原理图、库或配置不同 '+str(k))
    replacement=exported(rows)
    full=''.join(replacement if k==key else doc for k,doc in docs.items())
    with zipfile.ZipFile(path) as base,zipfile.ZipFile(outfile,'x')as z:
        for obj in base.infolist():
            if obj.filename=='IMAGE/'+key[1]+'.webp':continue
            z.writestr(obj,full.encode() if obj.filename==name else base.read(obj))
    _,edited=unpack(outfile)
    check(docs.keys()==edited.keys() and all(edited[k]==s for k,s in docs.items() if k!=key),'其他板页或原理图发生变化')
    check(sha(path.read_bytes())==original_hash,'输入发生变化')
    return dict(source_sha256=original_hash,preserved_other_documents=len(edited)-1,target=key[1])


def native_audit(readback):
    """Check only real EDA responses. Never synthesize a pass from a historical result."""
    wanted=asset('native-rules')
    check(readback['ok'] is True and readback['issues']==[],'原生 DRC 未通过或缺明细')
    def group_map(g):
        return {item['name']:sorted(tuple(sorted(p)) for p in item['padPairs'])for item in g}
    compare_map(group_map(wanted['groups']),group_map(readback['groups']),'原生组')
    expected={(q['group_name'],tuple(sorted([q['first'],q['second']]))):float(q['native_mil'])for q in table('pairs')}
    got={(k,tuple(sorted(b['padPair']))):float(b['minWireLength'])for k,v in readback['lengths'].items()for b in v}
    check(got.keys()==expected.keys() and sum(len(q) for q in readback['lengths'].values())==77,'原生长度端点不一致')
    delta=max(abs(got[p]-expected[p]) for p in got)
    check(math.isfinite(delta) and all(math.isfinite(n) for n in got.values()) and delta<=1e-6,'长度偏差 '+str(delta)+' mil')
    def classes(q):
        return {x['name']:(x.get('Safe Spacing'),x.get('Track'),sorted(p['name'] for p in x.get('sub',[]))) for x in q}
    compare_map(classes(wanted['net']),classes(readback['net']),'网络规则及成员')
    check(readback['cfg']==wanted['cfg'],'规则矩阵变化')
    check(readback['stack']==wanted['stack'],'原生物理叠层变化')
    return dict(pairs=77,max_error_mil=delta,strict_drc=True,issue_count=0)

def checked_source():
    rows=build_rows()
    blob=active(rows);src=blob.decode()
    check(sha(blob)==asset('baseline')['active_sha256'],'活动板源码摘要不符')
    return rows,blob,index(src)

def build(args):
    from routes import nets,topology
    rows,blob,x=checked_source()
    board=exported(rows)
    check(sha(board.encode())==asset('baseline')['pcb_export_sanitized_sha256'],'工程板页摘要不符')
    routes=nets(x,table('pins'));stats=topology(routes,ROOT)
    target=args.out.resolve()
    check(not target.exists() or (target.is_dir() and not any(target.iterdir())),'输出目录已有内容。请指定新目录')
    target.mkdir(parents=True,exist_ok=True)
    native=target/'PCB1.epcb.source';pkg=target/'PCB1.epro2'
    report={'offline':True,'scope':'PCB1','topology':stats}
    if args.host:
        check(bool(args.pcb),'给现有工程生成副本时须指定 --pcb')
        report['host']=match_host(args.host,args.pcb,rows,pkg)
    else:
        check(not args.pcb,'--pcb 仅与 --host 合用')
        archive(pkg,board)
    native.write_bytes(blob)
    for tag,path in [('active',native),('project',pkg)]:
        result=audit(path,args.pcb)
        check(result['ok'] and (result.get('byte_exact')or result.get('pcb_section_matches')),'生成后验证失败 '+serial(result))
        if tag=='project' and not args.host:check(result['all_data_matches'],'工程数据未精确复现')
        report[tag]=result
    if args.stages:
        sub=target/'stages';sub.mkdir()
        phases={'01-place':{'VIA','LINE','TEARDROP','REGION','FILL','POUR','POURED','LAYER_FILL'},
            '02-routes':{'TEARDROP','REGION','FILL','POUR','POURED','LAYER_FILL'},
            '03-copper-commands':{'POURED','LAYER_FILL'}}
        report['stages']={}
        for name,omit in phases.items():
            b=active(rows,omit);z=index(b.decode())
            check(set(z)==set(x)-omit and all(z[k]==x[k]for k in z),'分阶段图元不一致')
            (sub/(name+'.source')).write_bytes(b);report['stages'][name]=sha(b)
    if args.atlas:
        from atlas import render
        render(target/'PCB1.html',x,routes,table('pins'))
    save(target/'nets.json',routes);save(target/'audit.json',report)
    (target/'SHA256SUMS.txt').write_text(''.join(sha(p.read_bytes())+'  '+p.relative_to(target).as_posix()+'\n' for p in sorted(target.rglob('*'))if p.is_file()),encoding='utf8')
    print(serial(dict(ok=True,out=str(target),source_sha256=sha(blob),archive=report['project']['pcb_section_matches'],**stats)))
    return 0

def lookup(args):
    from routes import nets
    rows,blob,x=checked_source()
    pins=table('pins')
    if args.net is not None:
        name=args.net
        route=nets(x,pins)
        check(name in route,'无此网络 '+name)
        info={'net':name,**route[name]}
        info['pad_geometry']=[a for a in pins if a['net']==name]
        info['pairs']=[a for a in table('pairs') if a['first'].replace(':','.')in info['pads']]
        info['vias']=[a for a in table('holes')if a['net']==name]
        info['zones']=[dict(kind=k,id=i,layer=v['layerId'])for k in ('POUR','FILL')for i,v in x[k].items()if v['netName']==name]
        if args.full:
            info['segments']=[a for a in table('segments')if a['net']==name]
            info['teardrops']=[a for a in table('teardrops')if a['net']==name]
    else:
        part,_,pin=args.part.partition('.')
        q=[a for a in table('placement') if a['ref']==part]
        pads=[a for a in pins if a['ref']==part and (not pin or a['pin']==pin)]
        check(q and pads,'无此位号或焊盘 '+args.part)
        info={'placement':q[0],'attrs':asset('links')[part][0],'pads':pads}
        if pin:
            net=pads[0]['net'];u,v=float(pads[0]['x_mil']),float(pads[0]['y_mil'])
            info['peers']=[a['ref']+'.'+a['pin']for a in pins if net and a['net']==net and a not in pads]
            info['nearest_same_net_vias_by_center']=sorted([dict(**p,distance_mil=math.hypot(u-float(p['x_mil']),v-float(p['y_mil']))) for p in table('holes') if net and p['net']==net],key=lambda p:p['distance_mil'])[:3]
    print(json.dumps(info,ensure_ascii=False,indent=2));return 0

def main():
    cli=argparse.ArgumentParser(description='LPC3250 四层 PCB1 离线生成、核验与逐网查询')
    subs=cli.add_subparsers(dest='cmd',required=True)
    build_args=subs.add_parser('build');build_args.add_argument('--out',type=Path,required=True)
    build_args.add_argument('--stages',action='store_true');build_args.add_argument('--atlas',action='store_true')
    build_args.add_argument('--host',type=Path);build_args.add_argument('--pcb')
    v=subs.add_parser('verify');v.add_argument('path',type=Path);v.add_argument('--pcb')
    v.add_argument('--readback',type=Path);v.add_argument('--strict',action='store_true')
    l=subs.add_parser('show');q=l.add_mutually_exclusive_group(required=True)
    q.add_argument('--net');q.add_argument('--part');l.add_argument('--full',action='store_true')
    a=cli.parse_args();manifest()
    if a.cmd=='build':return build(a)
    if a.cmd=='show':return lookup(a)
    r=audit(a.path,a.pcb)
    if a.strict:r['ok']=r['ok'] and r.get('byte_exact',r.get('pcb_section_matches',False))
    if a.readback:
        vals=json.loads(a.readback.read_text('utf-8-sig'))
        check(vals['pcb']==r['pcb_id'] and vals['source_sha256']==r['sha256'] and r['format']=='source','回读未绑定该活动板页')
        r['native_drc']=native_audit(vals)
    print(json.dumps(r,ensure_ascii=False,indent=2))
    return 0 if r['ok'] else 1

if __name__=='__main__':
    for fd in (sys.stdout,sys.stderr):fd.reconfigure(encoding='utf-8')
    try:sys.exit(main())
    except (ValueError,KeyError,StopIteration,TypeError,IndexError,OSError,zipfile.BadZipFile) as exc:
        print('PCB1 终止 | '+str(exc),file=sys.stderr);sys.exit(2)
