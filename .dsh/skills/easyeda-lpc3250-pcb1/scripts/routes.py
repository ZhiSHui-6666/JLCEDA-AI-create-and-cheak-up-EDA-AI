"""PCB1-specific centerline reconstruction. Native DRC and native lengths remain independent."""
from collections import defaultdict,Counter
from math import hypot,cos,sin,radians
from heapq import heappush,heappop
import re,csv

def memory(n):
    return bool(re.fullmatch(r'A(?:[0-9]|1[0-9])|D(?:[0-9]|1[0-5])|SDR_CLK|SDR_CKE0|LNSDCS0|LNSDRAS|LNSDCAS|NWE|NCS0|NOE|LDQM[01]',n))

def graph(net,lines,holes,pads):
    """Use contacts only on this net. Project off-center via and pad entries to copper lines."""
    g={};pp={};term={};support=[]
    def node(z,x,y):
        for p in g:
            if p[0]==z and hypot(p[1]-x,p[2]-y)<.04:return p
        p=(z,x,y);g[p]={};return p
    def add(a,b,w=None):
        if a==b:return
        if w is None:w=hypot(a[1]-b[1],a[2]-b[2])
        g[a][b]=w;g[b][a]=w
    for r in lines:
        z=r['layerId'];add(node(z,r['startX'],r['startY']),node(z,r['endX'],r['endY']))
    def anchor(z,x,y,tol):
        dist,q=min((hypot(p[1]-x,p[2]-y),p)for p in g if p[0]==z)
        if dist<=.055:return q
        fits=[]
        for p,edges in g.items():
            if p[0]!=z:continue
            for b,w in edges.items():
                if p>b or not w or b[0]!=z:continue
                dx=b[1]-p[1];dy=b[2]-p[2]
                u=max(0,min(1,((x-p[1])*dx+(y-p[2])*dy)/(w*w)))
                xx=p[1]+u*dx;yy=p[2]+u*dy
                fits.append((hypot(xx-x,yy-y),p,b,xx,yy))
        dist,p,b,xx,yy=min(fits)
        if dist>tol:raise ValueError(f'{net} 找不到接触 {x} {y} {z}')
        a=node(z,xx,yy)
        if a not in (p,b):
            del g[p][b],g[b][p];add(a,p);add(a,b)
        return a
    for v in holes:
        x,y,r=v['centerX'],v['centerY'],v['viaDiameter']/2+2.5
        add(anchor(1,x,y,r),anchor(2,x,y,r),0)
    for pad in pads:
        ref=pad['ref'];z=int(pad['layer']);x,y,a,w,h=[float(pad[k]) for k in ('x_mil','y_mil','pad_angle','width','height')]
        term[ref]=(z,x,y,radians(a),w,h)
        pp[ref]=anchor(z,x,y,hypot(w,h)/2+2.5)
    def components():
        ids={}
        for p in g:
            if p in ids:continue
            ids[p]=p;stack=[p]
            while stack:
                a=stack.pop()
                for b in g[a]:
                    if b not in ids:ids[b]=p;stack.append(b)
        return ids
    comp=components()
    if len(set(comp.values()))>1:
        gaps=[]
        for a in g:
            z,x,y=a
            for b in g:
                if a>=b or z!=b[0] or comp[a]==comp[b]:continue
                _,u,v=b;dist=hypot(x-u,y-v)
                if dist>90:continue
                why='cap' if dist<=5.0001 else ''
                for via in holes:
                    ox,oy=via['centerX'],via['centerY']
                    if max(hypot(x-ox,y-oy),hypot(u-ox,v-oy))<=via['viaDiameter']/2+2.5:why='via'
                for ref,p in pp.items():
                    k,ox,oy,t,w,h=term[ref]
                    if k==z and p in (a,b) and all(abs((i-ox)*cos(t)+(j-oy)*sin(t))<=w/2+2.5 and abs((j-oy)*cos(t)-(i-ox)*sin(t))<=h/2+2.5 for i,j in ((x,y),(u,v))):
                        why='pad'
                if why:gaps.append((dist,a,b,why))
        for dist,a,b,why in sorted(gaps):
            if comp[a]==comp[b]:continue
            if why=='pad':
                ref=next(k for k,p in pp.items() if p in (a,b))
                p=node(*term[ref][:3]);pp[ref]=p;add(a,p);add(b,p)
            else:add(a,b)
            support.append(why);comp=components()
    if len(set(comp.values()))!=1:raise ValueError(net+' 存在分离线段')
    def shortest(source):
        dist={source:0.};prev={source:None};heap=[(0.,source)]
        while heap:
            cost,p=heappop(heap)
            if cost>dist[p]:continue
            for q,w in g[p].items():
                val=cost+w
                if val<dist.get(q,float('inf')):
                    dist[q]=val;prev[q]=p;heappush(heap,(val,q))
        return dist,prev
    start=pp['U1'];d,pred=shortest(start)
    answer={'tree':sum(map(len,g.values()))==2*(len(g)-1),'contacts':dict(Counter(support)),
            'from_U1_mil':{k:d[v]for k,v in pp.items() if k!='U1'}}
    if 'U16'in pp and 'U20'in pp:
        a,b=pp['U16'],pp['U20'];route=[b]
        while route[-1]!=start:route.append(pred[route[-1]])
        da,_=shortest(a);# A via contributes no length. Prefer the physical three-way junction over the other layer.
        closest=min(da[u] for u in route)
        ties=[v for v in reversed(route) if abs(da[v]-closest)<1e-8]
        branch=min(ties,key=lambda v:(v!=a,len(g[v])<3))
        answer.update(tap=branch,tap_degree=len(g[branch]),equidistant_contacts=ties,stub_mil=da[branch],U16_U20_mil=da[b],kind='支路'if da[branch]>.05 else '过焊盘')
    return answer

def nets(x,pin_table):
    report={}
    for p in pin_table:
        if p['net']:report.setdefault(p['net'],{'pads':[],'lines':[],'holes':[]})['pads'].append(p)
    for v in x['VIA'].values():report[v['netName']]['holes'].append(v)
    for v in x['LINE'].values():report[v['netName']]['lines'].append(v)
    out={}
    for net,r in sorted(report.items()):
        segments=r['lines']
        out[net]=dict(pads=[p['ref']+'.'+p['pin']for p in r['pads']],via_count=len(r['holes']),
            layers=dict(Counter(v['layerId']for v in segments)),widths=dict(Counter(v['width']for v in segments)),
            total_mil=sum(hypot(v['endX']-v['startX'],v['endY']-v['startY'])for v in segments))
        if memory(net):out[net]['graph']=graph(net,segments,r['holes'],r['pads'])
    return out

def topology(routes,root):
    buses={k:r for k,r in routes.items() if 'graph'in r}
    shared={k:r['graph']for k,r in buses.items()if 'tap'in r['graph']}
    counts=dict(Counter(q['kind']for q in shared.values()))
    if len(buses)!=46 or len(shared)!=32 or counts!={'支路':21,'过焊盘':11}:raise ValueError('存储总线拓扑 '+str(counts))
    with (root/'references/taps.csv').open('r',encoding='utf-8-sig') as f:
        for row in list(csv.reader(f))[1:]:
            q=shared[row[0]]
            got=[*q['tap'][1:],q['stub_mil'],q['from_U1_mil']['U16'],q['U16_U20_mil'],q['from_U1_mil']['U20']]
            if (q['tap'][0],q['tap_degree'],len(q['equidistant_contacts']))!=tuple(map(int,row[11:14])):raise ValueError(row[0]+' 接点层或连接度变化')
            if any(abs(a-float(b))>.001 for a,b in zip(got,row[4:10])):raise ValueError(row[0]+' 分叉位置或长度变化 '+str(got))
    return dict(memory_nets=len(buses),memory_vias=sum(r['via_count'] for r in buses.values()),
                shared=len(shared),tap_kinds=counts,tree_nets=sum(q['graph']['tree']for q in buses.values()))
