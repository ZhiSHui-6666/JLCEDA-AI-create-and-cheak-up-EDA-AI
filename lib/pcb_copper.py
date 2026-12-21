"""Read only the supported absolute metric Gerber subset. No extraction."""
import bisect
from collections import Counter
import io
import json
from math import ceil, cos, sin, atan2, pi, hypot
import re
import sys
from zipfile import ZipFile

STEP = .02


def layer(z, ext):
    files = [f for f in z.infolist() if f.filename.upper().endswith(ext)]
    if len(files) != 1 or files[0].file_size > 32_000_000:
        raise ValueError('铜层文件缺失、重复或过大 ' + ext)
    lines = z.read(files[0]).decode('utf-8-sig').splitlines()
    if not {'%MOMM*%', '%FSLAX45Y45*%', 'M02*'}.issubset(lines):
        raise ValueError('铜层格式缺测 ' + ext)
    return lines


def check_strip(check, labels, hits, root, lo):
    """Horizontal cuts through a round-ended corridor, in the anchor's component."""
    target = hits.get(check['anchor'])
    radius = check['width']/2
    pts = [(x*.0254, y*.0254) for x,y in check['points']]
    reliefs = [(x*.0254,y*.0254,r*.0254) for x,y,r in check.get('reliefs',[])]
    if radius < STEP or len(pts)<2:
        raise ValueError('走廊过窄或缺少端点')
    if target is None:
        return False
    for (x,y),(u,v) in zip(pts,pts[1:]):
        length = hypot(u-x,v-y)
        if length < 1e-8:
            raise ValueError('投影存在零长段')
        if sum(d[2] for d in reliefs)>=length:
            raise ValueError('换层避空超过可核线段，需 CAM 复核')
        dx,dy = (y-v)*radius/length,(u-x)*radius/length
        start = ceil((min(y,v)-radius-lo)/STEP-.5)
        stop = ceil((max(y,v)+radius-lo)/STEP-.5)
        if start<0 or stop>len(labels):
            return False
        for i in range(start,stop):
            h = lo+(i+.5)*STEP
            xs = []
            for a,b in ((x,y),(u,v)):
                if abs(b-h)<=radius:
                    r = max(0,radius**2-(b-h)**2)**.5
                    xs.extend((a-r,a+r))
            if v!=y:
                for sign in (1,-1):
                    t = (h-y-sign*dy)/(v-y)
                    if 0<=t<=1:
                        xs.append(x+sign*dx+t*(u-x))
            if not xs:
                continue
            low,high = min(xs),max(xs)
            # Circular endpoint clearances only. A slot beyond the declared
            # antipad or anywhere in the middle still breaks the projection.
            required = [(low,high)]
            for cx,cy,r in reliefs:
                if abs(h-cy)>r:
                    continue
                delta = max(0,r*r-(h-cy)**2)**.5
                required = [(a,b) for left,right in required
                            for a,b in [(left,min(right,cx-delta)),(max(left,cx+delta),right)]
                            if b-a>1e-8]
            for start_x,end_x in required:
                if not any(a<=start_x+1e-7 and b>=end_x-1e-7 and root(k)==target for a,b,k in labels[i]):
                    return False
    return True


def polygon_scan(lines, probes, checks=()):
    # Scan just the actual drawing range, including off-center boards.
    ys = [int(x)/1e5 for l in lines if l.startswith('G0') for x in re.findall(r'Y(-?\d+)', l)]
    lo, hi = min(ys)-6, max(ys)+6
    if hi-lo > 1200:
        raise ValueError('铜层超出扫描范围')
    rows = [[] for _ in range(ceil((hi-lo)/STEP))]

    def row(y):
        return max(0, min(len(rows), ceil((y-lo)/STEP-.5)))

    # Track positive copper regions separately from pads and strokes.
    regions = [[] for _ in rows]

    def fill(pts, region=False):
        cuts = {}
        for (x,y),(u,v) in zip(pts, pts[1:]+pts[:1]):
            if v == y:
                continue
            for i in range(row(min(y,v)), row(max(y,v))):
                cuts.setdefault(i, []).append(x+(u-x)*((i+.5)*STEP+lo-y)/(v-y))
        for i,xs in cuts.items():
            xs.sort()
            if len(xs)%2:
                raise ValueError('铜区轮廓未闭合')
            for a in ([rows[i],regions[i]] if region or not dark else [rows[i]]):
                for left,right in zip(xs[::2], xs[1::2]):
                    f,g = bisect.bisect_left(a,left),bisect.bisect_right(a,right)
                    a[f:g] = ([left] if f%2 != dark else []) + ([right] if g%2 != dark else [])

    def capsule(x,y,u,v,r):
        t = atan2(v-y,u-x)
        fill([(a+r*cos(t+i*pi/32),b+r*sin(t+i*pi/32))
              for a,b,k in [(u,v,-16),(x,y,16)] for i in range(k,k+33)])

    ap, pts, dark, pen, d = {}, None, True, None, None
    for line in lines:
        if line.startswith('%ADD'):
            code,kind,w,h = re.fullmatch(r'%ADD(\d+)([COR]),([\d.]+)(?:X([\d.]+))?\*%',line).groups()
            ap[int(code)] = (kind,float(w),float(h or w))
        elif line.startswith('G54D'):
            d = int(line[4:-1])
        elif line in ('%LPD*%','%LPC*%'):
            dark = line == '%LPD*%'
        elif line == 'G36*':
            pts = []
        elif line == 'G37*':
            if len(pts)<3 or hypot(pts[-1][0]-pts[0][0],pts[-1][1]-pts[0][1])>.001:
                raise ValueError('铜区未闭合')
            fill(pts,region=True)
            pts = None
        elif line.startswith(('G01','G02','G03')):
            co = {k:int(v)/1e5 for k,v in re.findall(r'([XYIJ])(-?\d+)',line)}
            x,y = co['X'],co['Y']
            if line.endswith('D03*'):
                shape,w,h = ap[d]
                if shape == 'R':
                    fill([(x+i*w/2,y+j*h/2) for i,j in [(-1,-1),(1,-1),(1,1),(-1,1)]])
                else:
                    a,b = max(0,w-h)/2,max(0,h-w)/2
                    capsule(x-a,y-b,x+a,y+b,min(w,h)/2)
            elif pts is None:
                if line.endswith('D01*'):
                    shape,w,h = ap[d]
                    if shape!='C' or not line.startswith('G01'):
                        raise ValueError('暂不支持的走线光圈或弧')
                    capsule(*pen,x,y,w/2)
                pen = (x,y)
            else:
                if pts and line.endswith('D02*'):
                    raise ValueError('多轮廓需 CAM 复核')
                if not line.startswith('G01'):
                    a,b = pts[-1]
                    cx,cy = a+co['I'],b+co['J']
                    r,t = hypot(a-cx,b-cy),atan2(b-cy,a-cx)
                    dt = (atan2(y-cy,x-cx)-t)%(2*pi)
                    if line.startswith('G02'):
                        dt -= 2*pi
                    n = max(1,ceil(abs(dt)/.035))
                    pts.extend((cx+r*cos(t+i*dt/n),cy+r*sin(t+i*dt/n)) for i in range(1,n))
                pts.append((x,y))
        elif line and not line.startswith(('G04','%FS','%MO','G75','M02')):
            raise ValueError('未支持的 Gerber 指令 '+line[:24])
    if pts is not None:
        raise ValueError('铜区结束标记缺失')
    parent,areas,prev,labels = [],[],[],[]

    def root(i):
        while i != parent[i]:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for xs in rows:
        cur,k = [],0
        for a,b in zip(xs[::2],xs[1::2]):
            if b-a < 1e-8:
                continue
            while k<len(prev) and prev[k][1]<=a:
                k += 1
            j,idx = k,len(parent)
            parent.append(idx)
            areas.append((b-a)*STEP)
            while j<len(prev) and prev[j][0]<b:
                parent[root(prev[j][2])] = idx
                j += 1
            cur.append((a,b,idx))
        labels.append(cur)
        prev = cur
    sizes = Counter()
    for i,area in enumerate(areas):
        sizes[root(i)] += area
    solid = set()
    for intervals,edges in zip(labels,regions):
        for a,b,idx in intervals:
            pos = bisect.bisect_right(edges,a)
            if pos%2 or (pos<len(edges) and edges[pos]<b):
                solid.add(root(idx))
    hits = {}
    for p in probes:
        x,y = p['X']*.0254,p['Y']*.0254
        i = int((y-lo)/STEP)
        if 0<=i<len(labels):
            idx = next((root(j) for l,r,j in labels[i] if l<=x<=r),None)
            if idx is not None:
                hits[p['id']] = idx
    contacts = set(hits.values())
    failed = [i for i,c in enumerate(checks) if not check_strip(c,labels,hits,root,lo)]
    return dict(failed=failed,checked=len(checks),floatingRegions=len(solid-contacts),
                regionComponents=sorted(solid),components={k:round(s,3) for k,s in sizes.items() if s>.0001},hits=hits,
                unanchoredMm2=round(sum(s for k,s in sizes.items() if k not in contacts),3))


def audit(content, requests):
    result = {}
    with ZipFile(io.BytesIO(content)) as z:
        for req in requests:
            try:
                lines = layer(z, req['ext'])
                row = dict(regions=lines.count('G36*'),flashes=sum(l.endswith('D03*') for l in lines),
                           draws=sum(l.endswith('D01*') for l in lines),stepMm=STEP)
                if row['regions']:
                    row.update(polygon_scan(lines, req['probes'], req.get('checks',())))
                result[req['layer']] = row
            except Exception as err:
                result[req['layer']] = {'missing':str(err)}
    return result


if __name__ == '__main__':
    import base64
    data = json.load(sys.stdin)
    print(json.dumps(audit(base64.b64decode(data['archive'],validate=True),data['requests'])))
