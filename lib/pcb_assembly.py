"""Offline EasyEDA Pro assembly checks. Read geometry as data, never extract ZIP members."""
import base64
import hashlib
import collections
import io
import itertools
import json
import math
import re
import sys
from zipfile import ZipFile

def require(condition, reason):
    if not condition:
        raise ValueError(reason)

def member(content,suffix):
    with ZipFile(io.BytesIO(base64.b64decode(content,validate=True))) as z:
        items=[x for x in z.infolist() if x.filename.lower().endswith(suffix.lower())]
        require(len(items)==1 and 0<items[0].file_size<=96*1024**2,'导出文件缺失、重复或过大 '+suffix)
        return z.read(items[0]).decode('utf-8-sig').splitlines()

def xy(p):
    return p['X']*.0254,p['Y']*.0254

def bounds(points):
    q=list(zip(*points))
    return [min(c) for c in q]+[max(c) for c in q]

def boxgap(a,b):
    dx=max(a[0]-b[3],b[0]-a[3]);dy=max(a[1]-b[4],b[1]-a[4])
    return math.hypot(max(0,dx),max(0,dy))+min(max(dx,dy),0)
def minus(u,v):return [a-b for a,b in zip(u,v)]
def cross(a,b):return [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]
def dot(u,v):return sum(a*b for a,b in zip(u,v))
def edge_triangle(p,q,t):
    a,b,c=t;u,v,w=minus(b,a),minus(c,a),minus(q,p)
    h=cross(w,v);det=dot(u,h)
    if abs(det)<1e-12:return
    s=minus(p,a);f=dot(s,h)/det;r=cross(s,u);g=dot(w,r)/det;l=dot(v,r)/det
    if 1e-8<l<1-1e-8 and f>1e-8 and g>1e-8 and f+g<1-1e-8:return [pi+l*wi for pi,wi in zip(p,w)]
def meet(x,y):return all(x[k]<=y[k+3] and y[k]<=x[k+3] for k in range(3))
def segd2(p,a,b):
    d=minus(b,a);s=dot(d,d)
    t=0 if s<1e-16 else max(0,min(1,dot(minus(p,a),d)/s))
    return sum((x+t*v-y)**2 for x,v,y in zip(a,d,p))
def tdist(p,t):
    a,b,c=t;u=minus(b,a);v=minus(c,a);w=minus(p,a);n=cross(u,v);det=dot(n,n)
    if det>1e-16:
        i=dot(cross(w,v),n);j=dot(cross(u,w),n)
        if min(i,j)>=0 and i+j<=det:return dot(w,n)**2/det
    return min(segd2(p,t[i-1],t[i]) for i in range(3))
def edist(a,b,c,d):
    u=minus(b,a);v=minus(d,c);w=minus(c,a);n=cross(u,v);det=dot(n,n)
    if det>1e-16:
        i=dot(cross(w,v),n);j=dot(cross(w,u),n)
        if 0<i<det and 0<j<det:return dot(w,n)**2/det
    return math.inf
def boxd(a,b):return sum(max(0,a[k]-b[k+3],b[k]-a[k+3])**2 for k in range(3))

def model_groups(obj,C):
    """Pro Parts OBJ uses contiguous material runs. Accept only a unique partition registered to every placed origin."""
    runs=[]
    for line in obj:
        if line.startswith('usemtl '):runs.append([])
        if line.startswith('v '):runs[-1].append(list(map(float,line[2:].split())))
    require(runs and runs[-1],'OBJ 缺少板体')
    board=bounds(runs.pop())
    require(len(board)==6 and board[2]<0 and abs(board[5])<.002,'无法辨认板体和零件坐标系')
    boxes=[bounds(pts) for pts in runs]
    paths={0:[]}
    for c in C.values():
        next_paths={}
        for start,seq in paths.items():
            points=[]
            for end in range(start,len(boxes)):
                if not boxes[end]:continue
                points.extend([boxes[end][:3],boxes[end][3:]])
                box=bounds(points)
                center=[(box[k]+box[k+3])/2 for k in (0,1)]
                if math.dist(center,xy(c))<=.10:
                    next_paths[end+1]=None if end+1 in next_paths or seq is None else seq+[end+1]
        paths=next_paths
    require(paths.get(len(runs)),'模型和位号无法唯一配准，检查原点、器件顺序和模型缺失')
    starts=[0]+paths[len(runs)]
    group={}
    models={}
    for ref,i,j in zip(C,starts,starts[1:]):
        models[ref]=bounds(p for ps in runs[i:j] for p in ps)
        for k in range(i,j):group[k]=ref
    return models,group

def inspect_mesh(obj,C,gap):
    models,group=model_groups(obj,C)
    gaps=sorted((boxgap(x,y),i,j) for (i,x),(j,y) in itertools.combinations(models.items(),2))
    vert=[None];faces=collections.defaultdict(list)
    idx=-1
    for line in obj:
        if line.startswith('usemtl '):idx+=1
        if line.startswith('v '):vert.append(list(map(float,line[2:].split())))
        if line.startswith('f ') and idx in group:
            t=[vert[int(s.split('/')[0])] for s in line.split()[1:]]
            require(len(t)==3 and all(len(v)==3 and all(map(math.isfinite,v)) for v in t),'OBJ 三角面格式异常')
            faces[group[idx]].append((bounds(t),t))
    require(all(faces[k] for k in models),'模型未读到三角面')
    def clash(i,j):
        A=[t for t in faces[i] if meet(t[0],models[j])]
        B=[t for t in faces[j] if meet(t[0],models[i])]
        for (r,f),(s,g) in itertools.product(A,B):
            if not meet(r,s):continue
            for u,v in [(f,g),(g,f)]:
                for k in range(3):
                    p=edge_triangle(u[k-1],u[k],v)
                    if p:return p
        # A closed part wholly inside another has no crossing edges. Do not
        # certify containment as free space when their extents are nested.
        for small,big in [(i,j),(j,i)]:
            if all(models[big][k]<=models[small][k] and
                   models[big][k+3]>=models[small][k+3] for k in range(3)):
                raise ValueError('三维范围嵌套，需复核实体 '+small+' '+big)
        return None
    def surf(i,j):
        A=sorted((boxd(t[0],models[j]),*t) for t in faces[i]);B=sorted((boxd(t[0],models[i]),*t) for t in faces[j])
        best=math.inf
        for dr,r,u in A:
            if dr>=best:break
            for ds,s,v in B:
                if ds>=best:break
                if boxd(r,s)>=best:continue
                best=min(best,min(tdist(p,u) for p in v),min(tdist(p,v) for p in u),min(edist(u[n-1],u[n],v[k-1],v[k]) for n in range(3) for k in range(3)))
        return math.sqrt(best)
    contacts=[]
    close=[]
    for d,i,j in gaps:
        if d>max(.65,gap):break
        hit=clash(i,j) if d<=0 else None
        if hit:
            contacts.append(dict(refs=[i,j],pointMm=list(map(rd,hit)),boxOverlapMm=rd(-d)))
        else:
            dd=surf(i,j)
            if dd<=max(.65,gap):
                close.append(dict(refs=[i,j],gapMm=round(dd,6)))
    return dict(contacts=contacts,close=close,modelCount=len(models),
                boxesMm={k:[rd(m[i]) for i in (0,1,3,4)] for k,m in models.items()})

def rd(v):return round(v,4)
def sd(x,y,cx,cy,w,h,r):
    dx=abs(x-cx)-w/2+r;dy=abs(y-cy)-h/2+r
    return math.hypot(max(dx,0),max(dy,0))+min(max(dx,dy),0)-r
def polygon_contains(x,y,pts):
    inside=False
    for (u,v),(m,n) in zip(pts,pts[1:]+pts[:1]):
        if (v>y)!=(n>y) and x<(m-u)*(y-v)/(n-v)+u:inside=not inside
    return inside

def artwork(data,suffix):
    lines=member(data['gerber'],'.'+suffix)
    require('%FSLAX45Y45*%' in lines and '%MOMM*%' in lines and 'M02*' in lines,'Gerber 单位、格式或结束标志无效 '+suffix)
    return lines

def flashes(lines):
    ap={};out=[]
    for line in lines:
        if m:=re.match(r'%ADD(\d+)([A-Za-z]+),(.*)\*%',line):
            key,t,v=m.groups();q=list(map(float,v.split('X')))
            require(t in ('RoundRect','C','R','O'),'未支持的光圈 '+t)
            if t=='RoundRect':r=q[0]/2;w,h=2*(abs(q[1])+r),2*(abs(q[2])+r)
            else:w=q[0];h=q[-1];r=0 if t=='R' else min(w,h)/2
            ap[key]=(w,h,r)
        if m:=re.match('G54D(\\d+)',line):dim=ap[m.group(1)]
        if m:=re.match(r'G01X(-?\d+)Y(-?\d+)D03',line):out.append([int(q)/1e5 for q in m.groups()]+list(dim))
    return out

def inspect_drills(b,data):
    if not b['Via']:return
    lines=member(data['gerber'],'Via.DRL')
    require('METRIC,LZ,0000.00000' in lines and 'G90' in lines and 'M30' in lines,'钻孔单位、坐标模式或结束标志无效')
    tools={}
    holes=[]
    diameter=None
    for s in lines:
        if m:=re.fullmatch(r'T(\d+)C([.\d]+)',s):
            tools[m[1]]=float(m[2])
        elif m:=re.fullmatch(r'T(\d+)',s):
            diameter=tools[m[1]]
        elif m:=re.fullmatch(r'X([-.\d]+)Y([-.\d]+)',s):
            require(diameter and diameter>0,'缺少钻孔刀具直径')
            holes.append(([float(m[1]),float(m[2])],diameter))
        elif s.startswith(('X','Y','T','G91','INCH')):raise ValueError('未知钻孔指令')
    require(len(holes)==len(b['Via']),'钻孔数量不一致')
    for via in b['Via']:
        match=min(holes,key=lambda h:math.dist(h[0],xy(via)))
        require(math.dist(match[0],xy(via))<=.001,'钻孔坐标不一致 '+via['id'])
        require(abs(match[1]-via['HoleDiameter']*.0254)<=.00001,'钻孔孔径不一致 '+via['id'])
        holes.remove(match)

def inspect_masks(b,data,C,out):
    """Bind mask flashes to pads by coordinates and compare actual drill circles."""
    pads={}
    masks=flashes(artwork(data,'GTS'))
    owners={c['id']+p['primitiveId']:ref for ref,c in C.items() for p in c['Pads']}
    require(len(masks)==len(b['Pad']),'顶层阻焊开窗与焊盘数量不符')
    for p in b['Pad']:
        x,y=xy(p)
        ref=owners[p['id']]
        found=[m for m in masks if math.dist((x,y),m[:2])<.003]
        require(len(found)==1,'阻焊开窗不唯一 '+ref)
        masks.remove(found[0])
        pads[p['id']]={'ref':ref,'mask':found[0],'number':ref+'.'+str(p['PadNumber'])}
    for v in b['Via']:
        x,y=xy(v)
        for pid,pad in pads.items():
            gap=sd(x,y,*pad['mask'])-v['HoleDiameter']*.0127
            if gap<=.25:out['openings'].setdefault(v['id'],{})[pid]={'maskGapMm':rd(gap)}
    return pads

def inspect_paste(b,data,out):
    lines=artwork(data,'GTP')
    paste=flashes(lines)
    regions=[]
    pts=None
    for s in lines:
        if s.startswith('G36'):pts=[]
        elif s.startswith('G37'):
            require(pts and len(pts)>=3,'钢网开口格式无效')
            regions.append(pts)
            pts=None
        elif pts is not None and s.startswith('G0'):
            m=re.fullmatch(r'G01X(-?\d+)Y(-?\d+)D0[12]\*',s)
            require(m,'不支持的锡膏多边形')
            pts.append([int(q)/1e5 for q in m.groups()])
    require(pts is None and (regions or paste),'未读到完整锡膏开口')
    for v in b['Via']:
        x,y=xy(v)
        rh=v['HoleDiameter']*.0127
        touch=any(sd(x,y,*m)<=rh for m in paste) or any(
                        polygon_contains(x,y,points) or any(segd2((x,y),points[i-1],points[i])<=rh**2 for i in range(len(points))) for points in regions)
        if touch:out['pasteVias'].append(v['id'])
    out['pasteChecked']=True

def rows(c,data):
    for line in data['fp'][c['Footprint']['uuid']].splitlines():
        if '||' not in line:continue
        key,row=line.split('||',1)
        yield json.loads(key),json.JSONDecoder().raw_decode(row)[0]

def native_vias(b,data,C):
    via={v['id']:v for v in b['Via']}
    for c in C.values():
        for key,row in rows(c,data):
            if key.get('type')!='VIA':continue
            k=c['id']+key['id']
            if k not in via:continue
            v=via[k]
            if (math.dist(trans(row['centerX'],row['centerY'],c),xy(v))<.003 and
                            abs(row['holeDiameter']-v['HoleDiameter'])<.01 and abs(row['viaDiameter']-v['Diameter'])<.01):
                yield k

def trans(x,y,c):
    a=math.radians(c['Rotation'])
    return [(x*math.cos(a)-y*math.sin(a)+c['X'])*.0254,(x*math.sin(a)+y*math.cos(a)+c['Y'])*.0254]


def inkseg(s1,s2):
    (x,y),(u,v),w=s1;(a,o),(r,t),z=s2
    m=(w+z)/2
    if max(x,u)+m<min(a,r) or max(a,r)+m<min(x,u) or max(y,v)+m<min(o,t) or max(o,t)+m<min(y,v):return False
    cross=lambda x,y,u,v:x*v-y*u
    den=cross(u-x,v-y,r-a,t-o)
    if den!=0 and 0<=cross(a-x,o-y,r-a,t-o)/den<=1 and 0<=cross(a-x,o-y,u-x,v-y)/den<=1:return True
    return any(segd2(p,*b[:2])<m*m for a,b in [(s1,s2),(s2,s1)] for p in a[:2])
def touch(A,B):return any(inkseg(m,n) for m in A for n in B)
def inkbox(o):
    pts=[p for s in o for p in s[:2]];x,y,u,v=bounds(pts);d=max(s[2] for s in o)/2
    return [x-d,y-d,0,u+d,v+d,0]

def inspect_silk(data,C,pads):
    """Use Gerber pen width, curved strokes and actual glyphs. Match outlines to the local footprint primitives."""
    t=artwork(data,'GTO')
    attrs=[v for v in data['attr'] if v.get('Layer')==3 and v.get('ValueVisible')]
    require({v['Value'] for v in attrs}==set(C) and len(attrs)==len(C),'可见位号、独立文字或丝印层待核')
    aps={}
    for l in t:
        if m:=re.match(r'%ADD(\d+)C,([.\d]+)',l):aps[m[1]]=float(m[2])
    groups=collections.defaultdict(list)
    idx=0
    d=None
    def belongs(x,y,v):
        u=x-v['X']*.0254
        w=y-v['Y']*.0254
        a=math.radians(v['Rotation'])
        size=v['FontSize']*.0254
        return v['AlignMode']==3 and -.04<=u*math.cos(a)+w*math.sin(a)<=len(v['Value'])*size*.8 and -.04<=w*math.cos(a)-u*math.sin(a)<=size*1.1
    for l in t[t.index('G04 Text Start*')+1:t.index('G04 Text End*')]:
        if l.startswith('G54D'):d=aps[l[4:-1]];continue
        if not l.strip():continue
        m=re.fullmatch(r'G01X(-?\d+)Y(-?\d+)D0([12])\*',l)
        require(m and d,'无法辨认位号笔画')
        x,y=[int(n)/1e5 for n in m.groups()[:2]]
        if m[3]=='2' and not belongs(x,y,attrs[idx]):idx+=1
        require(idx<len(attrs) and belongs(x,y,attrs[idx]),'位号笔画与属性坐标不符')
        if m[3]=='1':groups[attrs[idx]['Value']].append([prev,(x,y),d])
        prev=x,y
    require(set(groups)==set(C),'丝印与位号覆盖不一致')
    ends=[]
    for ref,c in C.items():
        for key,row in rows(c,data):
            if key.get('type') not in ('POLY','FILL') or row.get('layerId')!=3:continue
            path=row['path']
            for line in (path if type(path[0])==list else [path]):
                if line[0]=='CIRCLE':ends.append([ref,trans(line[1],line[2],c)]);continue
                k=0
                while k<len(line):
                    if line[k]=='L':k+=1
                    if line[k]=='ARC':k+=2
                    ends.append([ref,trans(*line[k:k+2],c)])
                    k+=2
    outlines=collections.defaultdict(list)
    def owner(x,y):
        return min((math.hypot(x-u,y-v),k) for k,(u,v) in ends)
    fill=False
    for l in t[t.index('G04 Text End*')+1:]:
        if l.startswith('G54D'):d=aps[l[4:-1]];continue
        if l.startswith('G36'):fill=True;continue
        if l.startswith('G37'):fill=False;continue
        if not l.startswith(('G01','G02','G03')):continue
        m=re.match(r'G0(\d)X(-?\d+)Y(-?\d+)(?:I(-?\d+)J(-?\d+))?D0(\d)',l)
        require(m and m[6] in ('1','2'),'不支持的封装丝印格式')
        x,y=int(m[2])/1e5,int(m[3])/1e5
        if m[6]=='2':prev=x,y;continue
        u,v=prev
        if m[1]=='1':pts=[prev,(x,y)]
        else:
            xx,yy=u+int(m[4])/1e5,v+int(m[5])/1e5
            r=math.hypot(u-xx,v-yy);ang=math.atan2(v-yy,u-xx);sw=(math.atan2(y-yy,x-xx)-ang)%(2*math.pi)
            if m[1]=='2':sw-=2*math.pi
            if abs(sw)<1e-6:sw=2*math.pi
            cnt=math.ceil(abs(sw)*12)
            pts=[(xx+r*math.cos(ang+sw*i/cnt),yy+r*math.sin(ang+sw*i/cnt)) for i in range(cnt+1)]
        nearref=min(owner(*prev),owner(x,y))
        if m[1]!='1':nearref=min(nearref,owner(xx,yy))
        require(nearref[0]<=.01,'无法归属丝印轮廓')
        for i in range(len(pts)-1):outlines[nearref[1]].append([pts[i],pts[i+1],.005 if fill else d])
        prev=x,y
    def label(key):
        return {'kind':'text' if key[0]=='T' else 'outline','ref':key[1:]}
    inks={**{'T'+r:g for r,g in groups.items()},**{'S'+r:g for r,g in outlines.items()}}
    ibox={r:inkbox(o) for r,o in inks.items()}
    # Text and outline are separate artwork even when they belong to the same part.
    inkpairs=[(u,v) for u,v in itertools.combinations(inks,2) if boxgap(ibox[u],ibox[v])<0 and touch(inks[u],inks[v])]
    badmask=[]
    for ref,o in inks.items():
        for n,p in pads.items():

            x,y,w,h,r=p['mask']
            if boxgap(ibox[ref],[x-w/2,y-h/2,0,x+w/2,y+h/2,0])>0:continue
            # segment against rounded rectangle incl. stroke width
            def touchmask(s):
                u,v,d=s
                if any(sd(*point,x,y,w,h,r)<d/2 for point in [u,v]):return True
                corners=[(x+i*(w/2-r),y+j*(h/2-r)) for i,j in [(-1,-1),(-1,1),(1,1),(1,-1)]]
                return any(inkseg(s,[corners[i-1],corners[i],r*2]) for i in range(4))
            if any(touchmask(s) for s in o):badmask.append(dict(ink=label(ref),pad=p['number']))
    return dict(inkPairs=[dict(first=label(u),second=label(v)) for u,v in inkpairs],maskPairs=badmask)

def inspect(request):
    b=request['board']
    data=request['data']
    C={c['Designator']:c for c in b['Component']}
    out=dict(missing=[],contacts=[],close=[],openings={},inkPairs=[],maskPairs=[],native=[],pasteChecked=False,pasteVias=[])
    if len(C)!=len(b['Component']) or not C:
        out['missing'].append('缺少唯一位号')
        return out
    def attempt(stage,fn):
        try:return fn()
        except Exception as error:
            out['missing'].append(stage+' '+type(error).__name__+' '+str(error)[:150])
    for item in data.get('errors',[]):out['missing'].append('采集缺测 '+str(item)[:180])
    if any(c['Layer']!=1 for c in C.values()):
        out['missing'].append('当前自动装配分析支持顶面贴装，底面器件需单独审查')
    def models():
        lines=member(data['obj'],'.obj')
        out['modelDigest']=hashlib.sha256('\n'.join(lines).encode('utf8')).hexdigest()
        return inspect_mesh(lines,C,request['gapMm'])
    out.update(attempt('模型',models) or {})
    out['native']=attempt('封装孔',lambda:list(native_vias(b,data,C))) or []
    attempt('钻孔',lambda:inspect_drills(b,data))
    pads=attempt('阻焊',lambda:inspect_masks(b,data,C,out))
    attempt('锡膏',lambda:inspect_paste(b,data,out))
    if pads:out.update(attempt('丝印',lambda:inspect_silk(data,C,pads)) or {})
    return out

if __name__=='__main__':
    print(json.dumps(inspect(json.load(sys.stdin)),allow_nan=False))
