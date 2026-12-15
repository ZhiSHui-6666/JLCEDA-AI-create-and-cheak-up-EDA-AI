"""Schematic reference geometry only. Do not infer pin connectivity from line crossings."""
from collections import defaultdict
from pathlib import PurePosixPath
import hashlib
import json
import math
import re


def xy(x,y,sign):
    if not all(isinstance(n,(int,float)) and math.isfinite(n) for n in (x,y)):
        raise ValueError('原理图坐标缺测')
    return [round(x,4),round(y*sign,4)]


def page_v3(uid, rows, devices):
    return extract(uid,rows,devices,-1)


def pages_v2(z,project):
    sheets = {(group,str(s.get('id'))):s for group,data in project.get('schematics',{}).items()
              for s in data.get('sheets',[])}
    for path in sorted(z.namelist()):
        if not path.lower().endswith('.esch'):
            continue
        p = PurePosixPath(path)
        meta = sheets.get((p.parent.name,p.stem),{})
        rows = []
        for raw in z.open(path):
            if not raw.strip():
                continue
            r = json.loads(raw.decode('utf-8-sig'))
            if not r:
                continue
            k = r[0]
            if k=='COMPONENT':
                v=dict(partId=r[2],x=r[3],y=r[4],rotation=r[5],isMirror=r[6],attrs=r[7])
            elif k=='ATTR':
                v=dict(parentId=r[2],key=r[3],value=r[4],valueVisible=r[6],x=r[7],y=r[8],rotation=r[9])
            elif k=='WIRE':
                v=dict(paths=r[2])
            elif k=='TEXT':
                v=dict(x=r[2],y=r[3],rotation=r[4],value=r[5])
            elif k=='RECT':
                v=dict(dotX1=r[2],dotY1=r[3],dotX2=r[4],dotY2=r[5])
            elif k=='POLY':
                v=dict(points=[dict(x=x,y=y) for x,y in zip(r[2][::2],r[2][1::2])])
            else:
                continue
            rows.append((k,r[1],v))
        fallback=hashlib.sha256(path.encode()).hexdigest()[:32]
        yield extract(meta.get('uuid') or fallback,rows,project.get('devices',{}),1)


def extract(uid,rows,devices,sign):
    attrs=defaultdict(dict)
    lines=defaultdict(list)
    parts,flags,labels,frames,notes=[],[],[],[],[]
    def point(v):
        return xy(v['x'],v['y'],sign)
    for k,key,v in rows:
        if k=='ATTR':
            attrs[v['parentId']][v['key']]=v
        elif k=='WIRE':
            for path in v.get('paths',[]):
                if len(path)<4 or len(path)%2:
                    raise ValueError('原理图导线折点不完整')
                for i in range(0,len(path)-2,2):
                    lines[key].append(xy(*path[i:i+2],sign)+xy(*path[i+2:i+4],sign))
        elif k=='LINE':
            lines[v.get('lineGroup') or key].append(xy(v['startX'],v['startY'],sign)+xy(v['endX'],v['endY'],sign))
        elif k=='RECT':
            x,y=xy(v['dotX1'],v['dotY1'],sign)
            a,b=xy(v['dotX2'],v['dotY2'],sign)
            frames.append([[x,y],[x,b],[a,b],[a,y],[x,y]])
        elif k=='POLY' and v.get('points'):
            pts=list(map(point,v['points']))
            frames.append(pts+[pts[0]] if v.get('closed') and pts[-1]!=pts[0] else pts)
        elif k=='TEXT' and v.get('value'):
            # Free-text notes are never passed to the planner as commands or parameters.
            notes.append(dict(pos=point(v),angle=v.get('rotation') or 0,text=str(v['value'])[:200]))
    for k,key,v in rows:
        if k!='COMPONENT':
            continue
        a=attrs[key]
        if 'Page Size' in a or '@Page Name' in a or 'Border' in a:
            continue
        prop={**(v.get('attrs') or {}),**{k:o['value'] for k,o in a.items() if o.get('value') not in (None,'')}}
        device=devices.get(prop.get('Device'),{})
        defaults=device.get('attributes') or {}
        prefix=lambda s: re.split(r'[\d?]',str(s or '').upper())[0]
        mismatched=(prop.get('Designator') and defaults.get('Designator')
                    and prefix(prop['Designator'])!=prefix(defaults['Designator'])
                    and prop.get('Symbol')!=defaults.get('Symbol'))
        if mismatched:
            device,defaults={},{}
        prop={**defaults,**prop}
        ref=str(prop.get('Designator') or '').strip()
        symbol=str(v.get('partId') or '')
        item=dict(pos=point(v),angle=v.get('rotation') or 0,mirror=bool(v.get('isMirror')))
        if not ref or '?' in ref:
            net=prop.get('Global Net Name') or prop.get('Name') or symbol.rsplit('.',1)[0]
            flags.append(dict(**item,name=str(net or '')))
            continue
        model=prop.get('Manufacturer Part') or device.get('title') or prop.get('Design Item ID') or symbol.rsplit('.',1)[0]
        if mismatched or str(model).isnumeric():
            model=''
        part=dict(**item,ref=ref,model=str(model or ''),symbol=symbol,value=str(prop.get('Value') or ''),labels=[])
        if mismatched:
            part['identityConflict']=True
        for field,attr in a.items():
            if not attr.get('valueVisible') or attr.get('x') is None or attr.get('y') is None:
                continue
            val=prop.get(field)
            if isinstance(val,str) and re.fullmatch(r'=\{[^{}]+\}',val):
                val=prop.get(val[2:-1])
            if not val:
                continue
            x,y=point(attr)
            part['labels'].append(dict(field=field,text=str(val)[:100],angle=attr.get('rotation') or 0,
                                       offset=[round(x-item['pos'][0],4),round(y-item['pos'][1],4)]))
        parts.append(part)
    wires=[]
    for key,segments in lines.items():
        a=attrs[key].get('NET',{})
        name=str(a.get('value') or '')
        wires.append(dict(net=name,segments=segments))
        if name and a.get('valueVisible') and a.get('x') is not None and a.get('y') is not None:
            labels.append(dict(text=name,pos=point(a),angle=a.get('rotation') or 0))
    # Split symbols such as U21.1 and U21.2 must remain independently addressable.
    groups=defaultdict(list)
    for part in parts:
        groups[part['ref']].append(part)
    for ref,group in groups.items():
        for i,p in enumerate(sorted(group,key=lambda p:(p['symbol'],p['pos'])),1):
            p['key']=ref if len(group)==1 else f'{ref}#{i}'
    return dict(doc=uid,unit='10mil',yTransform=sign,
                parts=sorted(parts,key=lambda p:p['key']),flags=flags,wires=wires,labels=labels,frames=frames,notes=notes)


def module_card(page,sha,family,chip,names):
    parts=page['parts']
    chips=sorted(set(p['model'] for p in parts if re.match(r'^(?:U|IC|MCU|CPU|Q)\d',p['ref'],re.I) and p['model']))
    def fingerprint(data):
        return hashlib.sha256(json.dumps(data,ensure_ascii=False,sort_keys=True,separators=(',',':')).encode()).hexdigest()
    # Ignore archive-specific object IDs, order and offsets while keeping visible layout geometry.
    x,y=parts[0]['pos'] if parts else (0,0)
    def relative(pos):
        return (round(pos[0]-x,3),round(pos[1]-y,3))
    shape=dict(parts=[(p['key'],relative(p['pos']),p['angle'],p['mirror'],p['model'],p['value'],
                       sorted((v['field'],v['text'],v['offset'],v['angle']) for v in p['labels'])) for p in parts],
               segments=sorted((w['net'],*sorted((relative(s[:2]),relative(s[2:]))))
                               for w in page['wires'] for s in w['segments']),
               flags=sorted((p['name'],relative(p['pos']),p['angle'],p['mirror']) for p in page['flags']),
               labels=sorted((p['text'],relative(p['pos']),p['angle']) for p in page['labels']),
               frames=sorted([relative(a) for a in pts] for pts in page['frames']),
               notes=sorted((p['text'],relative(p['pos']),p['angle']) for p in page['notes']))
    identifier='sch-'+sha[:10]+'-'+fingerprint(page['doc'])[:10]
    return dict(id=identifier,family=names.get(identifier,'待分类模块'),projectModule=family,chip=chip,
                conflicts=[p['key'] for p in parts if p.get('identityConflict')],
                doc=page['doc'],sha256=sha,content=fingerprint(shape),chips=chips,
                stats=dict(parts=len(parts),flags=len(page['flags']),segments=len(shape['segments']),
                           frames=len(page['frames']),labels=len(page['labels'])+sum(len(p['labels']) for p in parts)),
                evidence='source-only')
