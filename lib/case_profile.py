"""Analyse private evidence before aliasing. Output is a closed vocabulary plus numbers."""
import math
import re
from collections import Counter, defaultdict

# References and pin tables are documented in docs/release-2.9.md.
BUCK = {'4', '10', '20', '25', '34', '42'}
SUPPLY = {'11', '37', '12', '19', '20', '31', '40'}
LEVELS = ('无带网走线', '有布线证据', '完工已核', '规则已核', '样机已核')


def grade(routed, *, completion=False, drc=False, tested=False):
    # Only the maintainer's independently reviewed evidence may advance a grade.
    # Archive labels, self-reported "passed", and coverage never promote a case.
    level = int(bool(routed))
    if level:
        for fact in (completion, drc, tested):
            if fact is not True:
                break
            level += 1
    return dict(grade='Q'+str(level), meaning=LEVELS[level])


def classify(net, contacts):
    # Accept just known package/pin combinations and supporting topology.
    roles = set()
    for c, pin in contacts:
        model = str(c.get('model','')).upper().strip()
        pkg = str(c.get('footprint','')).upper()
        if (re.fullmatch(r'TPS6508641(?:_\d+)?',model) and pkg=='VQFN64'
                and str(pin) in BUCK and any(re.fullmatch(r'L\d+',p['ref']) for p,_ in contacts)):
            roles.add(('switch','TPS650864-SW'))
        if re.fullmatch(r'SN75DP159(?:_\d+)?',model) and pkg=='WQFN40' and str(pin) in SUPPLY:
            roles.add(('power','DP159-VCC' if str(pin) in ('11','37') else 'DP159-VDD'))
    if len(roles)==1:
        role,code=roles.pop()
        return dict(role=role,basis='pin-map',rule=code)
    if len(roles)>1:
        return dict(role='unknown',basis='review',rule='conflict')
    n=str(net or '').upper()
    if 'GND' in n or n in ('VSS','0V'):
        role='reference'
    elif re.search(r'VREF|VOSNS|REFIN|SENSE|(^|[_./-])(FB|VFB|COMP)\d*($|[_./-])',n):
        role='sensitive'
    elif re.search(r'(^|[_./-])(PH|SW|LX|PHASE)\d*($|[_./-])',n):
        role='switch'
    elif re.search(r'(^|[_./-])(?:[ADP]?V(?:DD|CC|TT|BAT|IN|OUT|BUS|PP|CORE)|LDO)|\d+(?:\.\d+)?V\d*(?:$|_)|(?:^|_)(?:V\dANA|\dV\d+[AB])$|ADVDD',n):
        role='power'
    else:
        return dict(role='unknown',basis='review',rule='topology')
    return dict(role=role,basis='name-only',rule='technical-token')


def profile(b):
    contacts=defaultdict(list)
    balls=[]
    ball_nets=set()
    inferred=0
    for c in b['components']:
        for pin,net in c['pins']:
            if net:
                contacts[net].append((c,pin))
        named=bool(re.search('BGA|CSP',str(c.get('footprint','')),re.I))
        grid=sum(bool(re.fullmatch(r'[A-Z]{1,2}\d{1,3}',str(pin))) for pin,_ in c['pins'])
        if named or grid>=16:
            inferred+=int(not named)
            balls.append(len(c['pins']))
            ball_nets.update(n for _,n in c['pins'] if n)
    purposes=[classify(n,contacts[n]) for n,_,_ in b['pours']]
    counts=defaultdict(Counter)
    # A via touching an endpoint on a shared BGA net is only a topology hint.
    points={(n,round(x,3),round(y,3)) for n,x,y,*_ in b['vias'] if n in ball_nets}
    ends=defaultdict(set)
    classes=defaultdict(Counter)
    groups=defaultdict(set)
    layers=defaultdict(set)
    roles={}
    for net,layer,x,y,u,v,width,arc in b['paths']:
        if not net:
            continue
        layers[net].add(layer)
        if net in ball_nets:
            for a,z in ((x,y),(u,v)):
                pt=(net,round(a,3),round(z,3))
                if pt in points:
                    ends[layer].add(pt)
        role=classify(net,contacts[net])['role'] if net not in roles else roles[net]
        roles[net]=role
        group='memory' if role=='unknown' and re.search('DQS|DRAM|DDR|SDQS|^DQ[0-9]',str(net),re.I) else role
        classes[layer][group]+=1
        row=counts[layer]
        row['segments']+=1
        if arc:
            row['arcs']+=1
        else:
            row['horizontal' if y==v else 'vertical' if x==u else 'diagonal']+=1
            row['straightMil']+=math.hypot(u-x,v-y)
        if re.search(r'DQS|(?:^|_)(?:DDR\d*|DRAM|DQ\d+|SDQS|SDRAM)',net,re.I):
            groups[layer].add(net)
    for _,layer,_ in b['pours']:
        counts[layer]['definitions']+=1
    usage=[]
    for layer in sorted(counts):
        row=counts[layer]
        usage.append(dict(layer=int(layer),segments=row['segments'],arcs=row['arcs'],
            nets=sum(layer in ids for ids in layers.values()),memoryHints=len(groups[layer]),
            bgaNetViaEnds=len(ends[layer]),segmentsByRole=dict(classes[layer]),
            horizontal=row['horizontal'],vertical=row['vertical'],diagonal=row['diagonal'],
            straightMil=round(row['straightMil'],2),definitions=row['definitions']))
    mode='layout' if not layers else 'routing-and-pours' if purposes else 'routing'
    return {**grade(layers),'stage':mode,'byLayer':usage,'bgaPinCounts':sorted(balls,reverse=True),'gridInferred':inferred,
            'crossLayerNets':sum(len(ids)>1 for ids in layers.values()),'purposes':purposes}
