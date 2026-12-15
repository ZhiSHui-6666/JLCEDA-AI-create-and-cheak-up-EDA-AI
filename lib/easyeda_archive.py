"""Read just the design facts needed by the local index. Never unpack or execute a project."""
import json
import math
from collections import defaultdict
from pathlib import PurePosixPath
from zipfile import ZipFile

COPPER = {'TOP', 'BOTTOM', 'SIGNAL', 'PLANE'}
PCB_TYPES = {'META','LAYER','COMPONENT','ATTR','PAD_NET','LINE','ARC','VIA','POUR','NET','POLY','PAD'}
SCH_TYPES = {'COMPONENT','ATTR','LINE','WIRE','RECT','POLY','TEXT'}
LIMIT = 512 * 1024 * 1024


def log_docs(stream):
    """Merge V3 records independent of their physical order, including tombstones."""
    docs = defaultdict(dict)
    current = None
    for raw in stream:
        line = raw.decode('utf-8-sig').strip()
        if not line:
            continue
        left, right = line.removesuffix('|').split('||', 1)
        h = json.loads(left)
        kind = h['type']
        if kind in ('DOCHEAD', 'DOCTYPE'):
            d = json.loads(right)
            current = (d['docType'], d['uuid'])
            client = d.get('client', '')
            continue
        if current is None:
            raise ValueError('缺少 DOCHEAD')
        if current[0] not in ('PCB','DEVICE','FOOTPRINT','SCH_PAGE'):
            continue
        if not (kind in ('META','DELETE_DOC') or current[0]=='PCB' and kind in PCB_TYPES
                or current[0]=='SCH_PAGE' and kind in SCH_TYPES):
            continue
        key = (kind, h.get('id', ''))
        rank = (-int(h.get('ticket', 0)), client)
        store = docs[current]
        if key not in store or rank < store[key][0]:
            store[key] = (rank, json.loads(right) if right else None)
    for (typ, uid), records in docs.items():
        if any(k == 'DELETE_DOC' for k, _ in records):
            continue
        yield typ, uid, [(k, ref, data) for (k, ref), (_, data) in records.items() if isinstance(data, dict)]


def new_board(name):
    return dict(title=name, layers={}, components=[], paths=[], vias=[], pours=[], outlines=[], nets=[], freePads=[])


def finish(b, parts, attrs, pins, devices, footprints):
    nets = set(b['nets'])
    for key, obj in parts.items():
        a = {**(obj.get('attrs') or {}), **attrs[key]}
        dev = devices.get(a.get('Device'), {})
        prop = {**(dev.get('attributes') or {}), **a}
        package = footprints.get(prop.get('Footprint'), {})
        model = prop.get('Manufacturer Part') or dev.get('title') or prop.get('Design Item ID') or ''
        item = dict(ref=prop.get('Designator') or '@'+key, model=str(model),
                    footprint=prop.get('PCB Footprint') or prop.get('Origin Footprint') or package.get('title') or prop.get('Supplier Footprint') or '',
                    value=prop.get('Value') or '', layer=obj['layerId'], x=obj['x'], y=obj['y'],
                    angle=obj.get('angle') or 0, locked=bool(obj.get('locked')), pins=sorted(pins[key]))
        b['components'].append(item)
        nets.update(n for _, n in pins[key])
    b['components'].sort(key=lambda p:p['ref'])
    for group in ['paths','vias','pours','freePads']:
        nets.update(p[0] for p in b[group])
    b['nets'] = sorted(n for n in nets if n)
    b['unmatchedPadNets'] = sum(len(v) for k,v in pins.items() if k not in parts)
    b['layers'] = dict(sorted(b['layers'].items()))
    b['unit'] = 'mil'
    return b


def read_v3(z, name, layouts=None):
    with z.open(name) as stream:
        docs = list(log_docs(stream))
    devices, footprints, boards, pages = {}, {}, [], []
    for typ, uid, rows in docs:
        meta = next((v for k, _, v in rows if k == 'META'), {})
        if typ == 'DEVICE':
            devices[uid] = meta
        if typ == 'FOOTPRINT':
            footprints[uid] = meta
            source = meta.get('source', '').split('|')[0]
            if source:
                footprints[source] = meta
        if typ == 'SCH_PAGE':
            pages.append(meta.get('title', uid))
    for typ, uid, rows in docs:
        if typ == 'SCH_PAGE' and layouts is not None:
            from lib.sch_archive import page_v3
            layouts.append(page_v3(uid, rows, devices))
        if typ != 'PCB':
            continue
        b = new_board(uid)
        parts, attrs, pins = {}, defaultdict(dict), defaultdict(list)
        for kind, key, v in rows:
            layer, net = v.get('layerId'), v.get('netName') or ''
            if kind == 'META':
                b['title'] = v.get('title') or uid
            elif kind == 'LAYER' and v.get('use') and v.get('layerType') in COPPER:
                b['layers'][layer or json.loads(key)[1]] = v['layerName']
            elif kind == 'COMPONENT':
                parts[key] = v
            elif kind == 'ATTR':
                attrs[v['parentId']][v['key']] = v.get('value')
            elif kind == 'PAD_NET':
                _, owner, num, *_ = json.loads(key)
                pins[owner].append([str(num), v.get('padNet') or ''])
            elif kind == 'NET':
                b['nets'].append(json.loads(key)[1])
            elif kind in ('LINE','ARC'):
                b['paths'].append([net,layer,v['startX'],v['startY'],v['endX'],v['endY'],v['width'],
                                   v['angle'] if kind == 'ARC' else 0])
            elif kind == 'VIA':
                b['vias'].append([net,v['centerX'],v['centerY'],v['holeDiameter'],v['viaDiameter']])
            elif kind == 'POUR':
                b['pours'].append([net,layer,v.get('path')])
            elif kind == 'POLY' and (layer == 11 or v.get('polyType') == 'BOARD_OUTLINE'):
                b['outlines'].append(v.get('path'))
            elif kind == 'PAD':
                b['freePads'].append([net,layer,v['centerX'],v['centerY'],v.get('num')])
        boards.append((uid, finish(b,parts,attrs,pins,devices,footprints)))
    return pages, boards


def read_v2(z, layouts=None):
    project = json.loads(z.read('project.json'))
    pages = [p.get('name') for group in project.get('schematics',{}).values() for p in group.get('sheets',[])]
    if layouts is not None:
        from lib.sch_archive import pages_v2
        layouts.extend(pages_v2(z,project))
    boards = []
    for name in z.namelist():
        if not name.endswith('.epcb'):
            continue
        uid = PurePosixPath(name).stem
        b = new_board(project.get('pcbs',{}).get(uid,uid))
        parts, attrs, pins = {}, defaultdict(dict), defaultdict(list)
        for line in z.open(name):
            if not line.strip():
                continue
            r = json.loads(line.decode('utf-8-sig'))
            if not r:
                continue
            kind = r[0]
            if kind == 'LAYER' and r[2] in COPPER and r[4] & 1:
                b['layers'][r[1]] = r[3]
            elif kind == 'COMPONENT':
                parts[r[1]] = dict(layerId=r[3],x=r[4],y=r[5],angle=r[6],attrs=r[7],locked=r[8])
            elif kind == 'ATTR':
                attrs[r[3]][r[7]] = r[8]
            elif kind == 'PAD_NET':
                pins[r[1]].append([str(r[2]),r[3] or ''])
            elif kind == 'NET':
                b['nets'].append(r[1])
            elif kind in ('LINE','ARC'):
                angle, width = (r[9],r[10]) if kind == 'ARC' else (0,r[9])
                b['paths'].append([r[3] or '',*r[4:9],width,angle])
            elif kind == 'VIA':
                b['vias'].append([r[3] or '',*r[5:9]])
            elif kind == 'POUR':
                b['pours'].append([r[3] or '',r[4],r[8]])
            elif kind == 'POLY' and r[4] == 11:
                b['outlines'].append(r[6])
            elif kind == 'PAD':
                b['freePads'].append([r[3] or '',r[4],r[6],r[7],r[5]])
        boards.append((uid,finish(b,parts,attrs,pins,project.get('devices',{}),project.get('footprints',{}))))
    return pages, boards


def read_snapshot(path):
    """Opt-in snapshots from tools/pcb-snapshot.mjs, kept separate from generic JSON."""
    s = json.loads(path.read_text(encoding='utf-8-sig'))
    t = s['target']
    if (s.get('unit') != 'mil' or t.get('kind') != 'pcb' or not t.get('projectId')
            or not t.get('documentId') or not s.get('sessionId') or not s.get('captured')):
        raise ValueError('快照单位、现场身份或采集时间不完整')
    b = new_board(path.name.removesuffix('.pcb-snapshot.json'))
    b['layers'] = {v['layerId']:v['layerName'] for v in s['stack']['layers'] if v['kind']=='copper'}
    if not b['layers'] or not s['Component'] or not s['Pad']:
        raise ValueError('快照的铜层、元件或焊盘缺测')
    parts, attrs, pins = {}, defaultdict(dict), defaultdict(list)
    pad_ids = set()
    for c in s['Component']:
        key = c['id']
        parts[key] = dict(layerId=c['Layer'],x=c['X'],y=c['Y'],angle=c['Rotation'],locked=c['PrimitiveLock'])
        fp = c.get('Footprint')
        attrs[key] = {'Designator':c['Designator'],'Manufacturer Part':c.get('ManufacturerId') or c.get('Name'),
                      'PCB Footprint':fp.get('name','') if isinstance(fp,dict) else fp}
        for p in c['Pads']:
            pad_ids.add(key+p['primitiveId'])
            pins[key].append([str(p['padNumber']),p.get('net') or ''])
    for p in s['Pad']:
        if p['id'] not in pad_ids:
            b['freePads'].append([p.get('Net') or '',p['Layer'],p['X'],p['Y'],p['PadNumber']])
    for typ in ('Line','Arc'):
        for r in s[typ]:
            b['paths'].append([r.get('Net') or '',r['Layer'],r['StartX'],r['StartY'],r['EndX'],r['EndY'],
                               r['LineWidth'],r['ArcAngle'] if typ=='Arc' else 0])
    b['vias'] = [[v.get('Net') or '',v['X'],v['Y'],v['HoleDiameter'],v['Diameter']] for v in s['Via']]
    b['pours'] = [[p.get('Net') or '',p['Layer'],p['ComplexPolygon']] for p in s['Pour']]
    b['outlines'] = [p['Polygon'] for p in s['Polyline'] if p['Layer']==11]
    return [], [(t['documentId'],finish(b,parts,attrs,pins,{},{}))]


def read_archive(path, layouts=None):
    if path.name.endswith('.pcb-snapshot.json'):
        return read_snapshot(path)
    with ZipFile(path) as z:
        if sum(i.file_size for i in z.infolist()) > LIMIT:
            raise ValueError('展开体积超过 512 MiB，需单独检查')
        if path.suffix.lower() == '.epro':
            return read_v2(z,layouts)
        names = [n for n in z.namelist() if n.endswith('.epru')]
        if len(names) != 1:
            raise ValueError('未找到唯一工程日志')
        return read_v3(z,names[0],layouts)


def metrics(b):
    paths = [p for p in b['paths'] if p[0] and p[1] in b['layers']]
    signals = {p[0] for p in paths}
    parts = b['components']
    return dict(layers=len(b['layers']), components=len(parts), pins=sum(len(c['pins']) for c in parts),
                nets=len(b['nets']), routedNets=len(signals), lines=sum(not p[7] for p in paths),
                arcs=sum(bool(p[7]) for p in paths), vias=len(b['vias']), pours=len(b['pours']),
                straightMil=round(sum(math.hypot(x-u,y-v) for _,_,x,y,u,v,_,a in paths if not a),2))
