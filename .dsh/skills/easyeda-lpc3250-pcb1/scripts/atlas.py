"""Offline inspection view. Native coordinates are preserved; rendering never feeds the compiler."""
import json,math
from pathlib import Path

def svg(p,scale=1,div=1):
    if p[0]=='R':
        _,x,y,w,h,a=p[:6];t=math.radians(a)
        pts=[(x+i*math.cos(t)-j*math.sin(t),y+i*math.sin(t)+j*math.cos(t))for i,j in ((0,0),(w,0),(w,-h),(0,-h))]
        return 'M'+'L'.join(f'{i*scale:g} {j*scale:g}'for i,j in pts)+'Z'
    if p[0]=='CIRCLE':
        _,x,y,r=p[:4];x*=scale;y*=scale;r*=scale
        return f'M{x-r} {y}a{r} {r} 0 1 0 {r*2} 0a{r} {r} 0 1 0 {-r*2} 0Z'
    x,y=p[:2];seq=[f'M{x*scale} {y*scale}'];i=2
    while i<len(p):
        if p[i]=='L':i+=1;continue
        if p[i]=='ARC':
            a,u,v=p[i+1:i+4];a/=div;i+=4
            dt=abs(math.sin(math.radians(a/2)))
            if dt>1e-10:
                r=math.hypot(u-x,v-y)*scale/(2*dt)
                seq.append(f'A{r:.7f} {r:.7f} 0 {int(abs(a)>180)} {int(a>0)} {u*scale} {v*scale}')
            else:seq.append(f'L{u*scale} {v*scale}')
        else:
            u,v=p[i:i+2];i+=2;seq.append(f'L{u*scale} {v*scale}')
        x,y=u,v
    return ''.join(seq)+'Z'

def render(path,x,routes,pins):
    a={'outline':svg(next(iter(x['POLY'].values()))['path']),'stats':routes,'planes':[]}
    a['drills']=[[b['centerX'],b['centerY'],b['hole']['width']] for b in x['PAD'].values()]
    a['vias']=[[b['netName'],b['centerX'],b['centerY']]for b in x['VIA'].values()]
    a['lines']=[[b[k] for k in ('netName','layerId','width','startX','startY','endX','endY')]for b in x['LINE'].values()]
    a['pins']=[[b['ref']+'.'+b['pin'],b['net'],int(b['layer']),*[float(b[k])for k in ('x_mil','y_mil','pad_angle','width','height')],b['shape'],float(b['drill'])] for b in pins]
    a['parts']={v['value']:[o['x'],o['y'],o['angle'],o['layerId']] for v in x['ATTR'].values() if v['key']=='Designator' for o in [x['COMPONENT'][v['parentId']]]}
    for i,b in x['POURED'].items():
        zone=x['POUR'][json.loads(i)[1]]
        for p in b['pourFill']:
            a['planes'].append([zone['netName'],zone['layerId'],''.join(svg(pp,10)for pp in p['path']),'pour'])
    for b in x['LAYER_FILL'].values():
        for v in b['fill']:
            a['planes'].append([v['netName'],v['layerId'],''.join(svg(p,1,10)for p in v['path']),'pour'])
    for b in x['FILL'].values():
        a['planes'].append([b['netName'],b['layerId'],''.join(svg(p)for p in b['path']),'fill'])
    for b in x['TEARDROP'].values():
        a['planes'].append([b['netName'],b['layerId'],svg(b['path']),'drop'])
    html=(Path(__file__).with_name('atlas.html')).read_text('utf8')
    path.write_text(html.replace('/*__DATA__*/',json.dumps(a,ensure_ascii=False,separators=(',',':')).replace('<',r'\u003c')),encoding='utf8')
