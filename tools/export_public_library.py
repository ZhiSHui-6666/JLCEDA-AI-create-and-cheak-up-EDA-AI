"""Export a reviewed geometry-only library. No source document, page text or archive path is copied."""
import argparse
from collections import Counter, defaultdict
from hashlib import sha256
import json
import math
from pathlib import Path
import re
import os
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile

if __package__:
    sys.path.insert(0,str(Path(__file__).resolve().parent))
from learn import LIB, MODULES, ROOT, SCH_NAMES, TOPICS, browser, save
from lib.easyeda_archive import metrics
from lib.case_profile import profile
from lib.sch_archive import module_card
from package_github import MANIFEST

PUBLIC = '.dsh/knowledge/public/'
# Keep only component identifiers and electrical tokens with a known meaning.
REF = re.compile(r'(?:R|C|L|D|U|Q|X|Y|Z|J|P|IC|MCU|CN|CPU|LED|FB|F|SW|RP|RN|TP|JP|TVS|K|T|B|BT|XTAL|ESD|CON|FUSE|H|BZ|KEY|S|M|W|V|A|E|DIP|ANT|USB|RJ|DDR|OSC|BGA|REG|XJ)\d{1,5}[A-Z]?',re.ASCII)
PIN = re.compile(r'(?:[A-Za-z]{0,2}\d{1,4}|[A-Z]|EP|PAD|GND|VCC|NC|TAB|SHIELD|[+-])',re.ASCII)
VALUE = re.compile(r'(?:\d{1,4}(?:\.\d{1,4})?(?:[rRkKM]\d{1,3})?\s*(?:[pfumkKnΜμµMG]?(?:[fFhHrRvVAWwΩ]|Hz|ohms?)?|[KkM])|DNP|NC|LED)',re.ASCII)
PACKAGE = re.compile(r'(?:(?:R|C|L|SMD|LED|FB|D|RES|CAP)?(?:0201|0402|0603|0805|1206|1210|1812|2010|2512)|(?:F?BGA|LFBGA|TFBGA|WFBGA|FBGA|FCBGA|CLG|QFN|LQFP|VQFN|QFP|SOT|TSSOP|SOIC|SSOP|SOP|DIP|DFN|SOD|WLCSP)[-_]?\d{1,4}(?:[-_]\d{1,3})?)',re.I|re.ASCII)
# Export a technical family rather than arbitrary suffixes from library symbols.
PART = re.compile(r'(?i)(?:^|[^A-Z0-9])(XC7Z0[123]0|XCZU5EV|RK3066|RK809-5|D133EBS|MT9700|LPC3250|TPS54302|TLV62569|STM32F103|JQ8900|HC-?05|SY8088IAAC|SY8088AAC|I\.?MX6Q|MCIMX6Q|MT4[01][A-Z]?\d{1,4}M\d{1,2}|K4[AB][0-9A-Z]{4,7}|H5[AT][0-9A-Z]{4,7}|HY57\d{3,8}|W25Q\d{1,3}|RTL82\d{2}|LAN87\d{2}|MAX485|CH34\d|ADV75\d\d|AMS1117|AT24C\d{1,3})',re.ASCII)
TOKENS = set("""GND AGND PGND DGND SGND GNDREF GNDA VBUS VDD VSS VCCA VCCD VCC VTT VREF VREFCA VREFDQ
VDDA VDDQ VDDIO VDDS VDDCORE VDDINT VIN VOUT VBAT BAT LOGIC CORE INT AUX IO PWR PMU PS PL PMIC
DDR DDR2 DDR3 DDR3L DDR4 DRAM DDRPHY SDR SDRAM SRAM RAM MEM LPDDR DDRIO VCCO VCCINT VCCAUX
DQS DQ DM DQM SDQS SDQM LDQS UDQS LDQSP LDQSN UDQSP UDQSN DQSP DQSN DQSL DQSU DQSNL DQSNU DQSN DQSP
ADDR ADDRESS DATA CLK CLKP CLKN CLOCK CK CKP CKN CKE CKB CLKOUT CLKIN CAS RAS WE CASN RASN WEN
ODT CS CSN SDRAS SDCAS SDWE SDCKE SDCLK SDCK SDCS SDODT SDQS RESET RST RESETN RSTN BA BG MA MD A D B
AC CA ACT ZQ ZQPAD ODT RESETB REF OUT IN P N DP DN DM TX RX TXD RXD RXC TXC TXP TXN RXP RXN
USB OTG LCD LVDS MIPI HDMI DSI CSI DVP CAM RGB DE HS VS HSYNC VSYNC HSIC TMDS SCL SDA SDAIN
SPI MOSI MISO SS SCK UART IIC I2C I2S QSPI TDI TDO TMS TCK JTAG EN PWREN ADC DAC DACOUT
SD SDIO SDMMC MMC EMMC CLK CMD DAT SDAT GPIO BANK PWM FAN LED CAN CANH CANL ETH RGMII RMII MII
PHY MDIO MDC REFCLK OSC XTAL XI XO XIIN FB SW LX BST BOOT BUCK LDO DCDC DC SYNC IRQ WDT
VINP VINN PCIE USBPHY VCCIO NC VCCBRAM VCCPLL LDM UDM DDRCLK SDCKE DQSIN DQSOUT""".split())
def signal(s):
    if not s or len(s)>42 or not re.fullmatch(r'[a-zA-Z0-9_+\-#.\[\]/]+',s):return False
    if re.search(r'\d{5}',s):return False
    if re.fullmatch(r'\+?\d{1,2}(?:[.]\d{1,3})?[Vv]\d{0,3}',s):return True
    words=re.findall('[A-Z]+',s.upper())
    if not words or len(words)>7:return False
    return all(w in TOKENS or re.fullmatch(r'(?:S?DQS?|DQM?|CK|CLK|CS|WE|CAS|RAS)[NPB]',w) for w in words)

def num(x):
    if type(x) not in (int,float) or not math.isfinite(x) or abs(x)>10**8:
        raise ValueError('几何数据不是有效数值')
    return x

def vector(v,n=2):
    if not isinstance(v,list) or len(v)!=n:raise ValueError('几何向量无效')
    return list(map(num,v))

def outline(path):
    if type(path) in (int,float):return num(path)
    if type(path) is list:return [outline(p) for p in path]
    if path in ('L','M','A','Z','ARC','CARC','LWPOLYLINE','CIRCLE','RECT','LINE','POLY','R','B','Q','C',None):return path
    raise ValueError('非标准轮廓')

def boundaries(path):
    try:return outline(path)
    except ValueError:return []

def digest(obj):
    return sha256(json.dumps(obj,ensure_ascii=False,sort_keys=True,separators=(',',':'),allow_nan=False).encode()).hexdigest()

def technical(v,pattern):
    s=str(v or '').strip()
    return s if pattern.fullmatch(s) else ''

def model(part):
    m=PART.search(str(part.get('model','')))
    return m[1].upper() if m else ''

class Names:
    def __init__(self):
        self.tables=defaultdict(dict)
    def get(self,kind,value):
        if value in ('',None):return ''
        raw=str(value)
        if (kind=='NET' and signal(raw)) or (kind=='REF' and REF.fullmatch(raw)) or (kind=='PIN' and PIN.fullmatch(raw)):
            return raw
        d=self.tables[kind]
        return d.setdefault(raw,f'{kind}_{len(d)+1:04d}')

def pcb(raw,title):
    names=Names()
    net=lambda x:names.get('NET',x)
    components=[]
    for c in raw['components']:
        components.append(dict(ref=names.get('REF',c['ref']),model=model(c),
          footprint=technical(c.get('footprint'),PACKAGE),value=technical(c.get('value'),VALUE),
          layer=num(c['layer']),x=num(c['x']),y=num(c['y']),angle=num(c['angle']),
          locked=bool(c['locked']),pins=[[names.get('PIN',k),net(v)] for k,v in c['pins']]))
    b=dict(title=title,unit='mil',layers={int(k):'铜层 '+str(int(k)) for k in raw['layers']},
      components=components,nets=[net(n) for n in raw['nets']],unmatchedPadNets=num(raw['unmatchedPadNets']),
      paths=[[net(row[0]),*vector(row[1:],7)] for row in raw['paths']],
      vias=[[net(row[0]),*vector(row[1:],4)] for row in raw['vias']],
      freePads=[[net(n),num(l),num(x),num(y),names.get('PIN',pin)] for n,l,x,y,pin in raw['freePads']],
      pours=[[net(n),num(l),boundaries(o)] for n,l,o in raw['pours']],
      outlines=[boundaries(o) for o in raw['outlines']])
    if len(set(b['nets']))!=len(raw['nets']):raise ValueError('网络编号冲突')
    return b

def schematic(raw,doc):
    names=Names()
    net=lambda x:names.get('NET',x)
    parts=[]
    for p in raw['parts']:
        ref=names.get('REF',p['ref'])
        unit=re.search(r'#\d{1,4}$',p['key'])
        key=ref+(unit[0] if unit else '')
        part=dict(ref=ref,key=key,model=model(p),value=technical(p['value'],VALUE),symbol='',
                  pos=vector(p['pos']),angle=num(p['angle']),mirror=bool(p['mirror']),labels=[])
        if p.get('identityConflict'):part['identityConflict']=True
        for lab in p['labels']:
            field=lab['field']
            if field not in ('Designator','Value','Name','Manufacturer Part'):continue
            val=ref if field=='Designator' else part['value' if field=='Value' else 'model']
            if val:part['labels'].append(dict(field=field,text=val,offset=vector(lab['offset']),angle=num(lab['angle'])))
        parts.append(part)
    if len({p['key'] for p in parts})!=len(parts):raise ValueError('原理图位号冲突')
    return dict(doc=doc,unit='10mil',yTransform=num(raw['yTransform']),parts=parts,notes=[],
        flags=[dict(name=net(f['name']),pos=vector(f['pos']),angle=num(f['angle']),mirror=bool(f['mirror'])) for f in raw['flags']],
        labels=[dict(text=net(f['text']),pos=vector(f['pos']),angle=num(f['angle'])) for f in raw['labels']],
        wires=[dict(net=net(w['net']),segments=[vector(v,4) for v in w['segments']]) for w in raw['wires']],
        frames=[[vector(v) for v in pts] for pts in raw['frames']])

def source(name):
    root=LIB/'local'
    if not re.fullmatch(r'index|[a-f0-9]{10}-[a-f0-9]{8}|sch-[a-f0-9]{10}-[a-f0-9]{10}',name):
        raise ValueError('非标准模块 ID')
    f=root/(name+'.json')
    if f.resolve()!=f or not f.is_file() or f.stat().st_nlink!=1:raise ValueError('模块缺失或链接')
    return json.loads(f.read_text(encoding='utf-8-sig'))

def export(folder):
    folder.mkdir(parents=True,exist_ok=False)
    db=source('index')
    if db.get('incomplete') or not db['boards'] or not db['schematics']:raise ValueError('原索引不完整')
    boards=[];pages=[]
    labels={i:(m['name'],m['chip'],v) for m in MODULES for i,v in m['versions'].items()}
    mapping={}
    variants=defaultdict(dict)
    report=Counter()
    for c in db['boards']:
        if c['id'] not in labels:raise ValueError('有未归类 PCB，请先复核模块名')
        family,chip,variant=labels[c['id']]
        title=family+' · '+variant
        mapping[c['sha256']]=(family,chip)
        raw=source(c['id'])
        analysis=profile(raw)
        b=pcb(raw,title)
        if len(analysis['purposes'])!=len(b['pours']):raise ValueError('铺铜定义次序发生变化')
        for k,(a,p) in enumerate(zip(raw['pours'],b['pours'])):
            if a[1]!=p[1] or boundaries(a[2])!=p[2]:raise ValueError('铺铜轮廓不一致')
            report['purpose-'+analysis['purposes'][k]['basis']]+=1
        report[analysis['grade']]+=1
        stats=metrics(b)
        if stats!=c['stats']:raise ValueError('PCB 统计不一致')
        report['netAliases']+=sum(n.startswith('NET_') for n in b['nets'])
        report['nets']+=len(b['nets'])
        report['paths']+=len(b['paths'])
        report['vias']+=len(b['vias'])
        report['omittedPolygons']+=sum(not p[2] for p in b['pours'])+sum(not p for p in b['outlines'])
        fingerprint=digest({k:v for k,v in b.items() if k!='title'})
        key=digest([title,fingerprint])
        case=key[:10]+'-'+key[10:18]
        known=sorted({p['model'] for p in b['components'] if p['model']})
        topics=[k for k,v in TOPICS.items() if any(x.lower() in (title+' '+chip+' '+' '.join(known)).lower() for x in v['match'])]
        sheets=sorted({SCH_NAMES[row['id']] for row in db['schematics'] if c['sha256']==row['sha256']})
        caution='走线只作几何参考，未核 DRC、时序和制造条件' if stats['routedNets'] else '未见带网走线，仅作布局参考'
        save(folder,case+'.json',b)
        boards.append(dict(id=case,family=family,variant=variant,title=title,chip=chip,
           stats=stats,profile=analysis,content=fingerprint,chips=known,topics=topics,sheets=sheets,netNames=b['nets'],
           evidence='source-only',cautions=[caution]))
    for i,c in enumerate(db['schematics'],1):
        family=SCH_NAMES[c['id']]
        project,chip=mapping.get(c['sha256'],('原理图模块',''))
        raw=source(c['id'])
        report['omittedNotes']+=len(raw['notes'])
        p=schematic(raw,'sheet-'+str(i))
        h=digest(p)
        r=module_card(p,h,project,chip,{})
        del r['sha256']
        r['family']=family
        group=variants[family]
        numvar=group.setdefault(r['content'],len(group)+1)
        r['title']=f'{family} · 版式 {numvar:02d}'
        if any(r['stats'][k]!=c['stats'][k] for k in ('parts','segments','frames','flags')):
            raise ValueError('原理图几何不一致')
        report['parts']+=len(p['parts'])
        report['segments']+=r['stats']['segments']
        save(folder,r['id']+'.json',p)
        pages.append(r)
    if len({r['id'] for r in boards+pages})!=len(boards)+len(pages):raise ValueError('模块编号冲突')
    summary=dict(modules=len({r['family'] for r in boards}),boards=len(boards),routed=sum(r['stats']['routedNets']>0 for r in boards),
        distinctBoards=len({r['content'] for r in boards}),schematicPages=len(pages),schematicModules=len(variants),
        distinctLayouts=len({r['content'] for r in pages}),documents=0,incomplete=0)
    out=dict(schema=2,summary=summary,boards=boards,schematics=pages,documents=[],sources={},incomplete=[])
    audit(out,folder,db)
    save(folder,'index.json',out)
    browser(folder,out)
    print(json.dumps(dict(summary=summary,quality=report,ddr3=[dict(module=b['title'],signals=b['stats']['routedNets'],
        kept=sum(bool(re.search('DQ|DQS|DRAM|SDQS',n,re.I)) for n in b['netNames'])) for b in boards if 'DDR3' in b['title']]),
        ensure_ascii=False),flush=True)
    return [PUBLIC+n for n in ('catalog.html','schematics.html','index.json')]+[PUBLIC+r['id']+'.json' for r in boards+pages]

SENSITIVE=re.compile(r'(?i)(?:[a-z]:[/\\]|[/\\](?:Users|home|AppData)[/\\]|@|wxid[_-]|https?://|[\w]+\.epro2?\b|1[3-9]\d{9}|(?:电话|微信|邮箱|地址[：:]|作者[：:]|姓名[：:])|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})')
def audit(db,folder,private):
    identifiers={x for r in private['boards']+private['schematics'] for x in (r['sha256'],r['id'],r['doc']) if isinstance(x,str) and len(x)>=8}
    def walk(x,field='root'):
        if type(x)==str:
            if x in identifiers:raise ValueError('出现来源标识字段 '+field)
            if field=='content' and re.fullmatch('[0-9a-f]{64}',x):return
            if SENSITIVE.search(x):raise ValueError('检测到敏感字段，拒绝导出 '+field)
        elif type(x)==list:
            for v in x:walk(v,field)
        elif type(x)==dict:
            for k,v in x.items():walk(k);walk(v,k)
        elif x is not None and type(x)!=bool:num(x)
    walk(db)
    for r in db['boards']+db['schematics']:
        walk(json.loads((folder/(r['id']+'.json')).read_text(encoding='utf8')))


def run_checks(clean):
    def run(*args):
        result=subprocess.run(['node',*args],cwd=clean,encoding='utf8',capture_output=True,timeout=40)
        if result.returncode:raise ValueError('公开库自检失败 '+args[0]+': '+result.stderr[:180])
        return json.loads(result.stdout)
    def pcb(*args):return run('tools/knowledge.mjs',*args)
    def sch(*args):return run('tools/sch-layout.mjs',*args)
    def check(ok):
        if not ok:raise ValueError('公开库与检索结果不符')
    summary=pcb('summary','--public')
    check(summary['boards'] and not summary['synthetic'] and summary['documents']==0)
    check(pcb('summary','--demo')['synthetic'])
    pair=pcb('search','RK3066','--public','--routed','--limit','3')
    check(pair['matches'] and any('双片 DDR3' in r['title'] for r in pair['boards']))
    first=next(r for r in pair['boards'] if '双片 DDR3' in r['title'])
    check(pcb('show',first['id'],'--public')['stats']['routedNets']>0)
    routed=pcb('net','四片 DDR3 存储模块 · 菊花链布线','DRAM_SDQS0','--public','--limit','2')
    check(routed['pathCount']>0 and routed['pinCount']>0)
    layouts=sch('search','DDR3','--public','--limit','3')
    check(not layouts['synthetic'] and layouts['matches']>0)
    match=layouts['layouts'][0]
    check(sch('focus',match['id'],'--public')['stats']['parts']>0)
    check(pcb('summary')['boards']==summary['boards'])
    check(pcb('summary')['dataset']=='公开脱敏模块库')
    check(sch('search','DDR3')['matches']==layouts['matches'])
    check(pcb('search','DDR3','--routed')['matches']>0)
    print(json.dumps(dict(defaultDataset=summary['dataset'],rk3066=first['routedNets'],
        ddr3Layouts=layouts['matches'],dqsSegments=routed['pathCount'],dqsPins=routed['pinCount']),ensure_ascii=False))

def install(stage,names,reference=None):
    """Publish only the reconstructed assets, never the source index or document texts."""
    if reference:
        # This option only checks equality. It does not extract files from an input archive.
        with ZipFile(reference) as z:
            if sorted(n for n in z.namelist() if n.startswith(PUBLIC))!=sorted(names):
                raise ValueError('上次审核的公开库文件列表不一致')
            for name in names:
                # Compare the same UTF-8/LF bytes that package_github.collect emits on Windows.
                if z.read(name)!=(stage/name).read_text(encoding='utf-8-sig').encode('utf8'):
                    raise ValueError('上次审核的公开库内容不一致 '+name)
        print('已逐字节对照上次脱敏发布包，共 '+str(len(names))+' 个公开库文件。')
    dest=ROOT/PUBLIC
    manifest=ROOT/MANIFEST
    if dest.resolve()!=dest or manifest.resolve()!=manifest or manifest.stat().st_nlink!=1:
        raise ValueError('不能通过链接安装公开库')
    old=json.loads(manifest.read_text(encoding='utf8'))
    listing=sorted({f for f in old if not f.startswith(PUBLIC)}|set(names))
    # Existing private files and unknown files are never replaced.
    for name in names:
        target=ROOT/name
        if target.resolve()!=target or target.is_symlink() or (target.exists() and
                (target.stat().st_nlink!=1 or name not in old and target.read_bytes()!=(stage/name).read_bytes())):
            raise ValueError('公开资源目标已占用，请先核对 '+name)
    dest.mkdir(parents=True,exist_ok=True)
    for name in names:
        os.replace(stage/name,ROOT/name)
    new_manifest=stage/'files.json'
    new_manifest.write_bytes((json.dumps(listing,ensure_ascii=False,indent=2)+'\n').encode())
    os.replace(new_manifest,manifest)
    print('公开案例和发布清单已更新，运行 npm run pack:github 验收并打包。')


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    group=parser.add_mutually_exclusive_group()
    group.add_argument('--check',action='store_true',help='校验脱敏和几何，默认不写入公开库')
    group.add_argument('--install',action='store_true',help='经授权后更新公开案例和发布清单')
    parser.add_argument('--compare',type=Path,help='逐文件核对已审核的公开库压缩包')
    args=parser.parse_args()
    if args.compare and not args.install:parser.error('--compare 配合 --install 使用')
    out=ROOT/'dist'
    if out.resolve()!=out:raise ValueError('发布目录不能是链接')
    out.mkdir(exist_ok=True)
    with TemporaryDirectory(dir=out,prefix='.library-') as work:
        stage=Path(work)
        names=export(stage/PUBLIC)
        if args.install:install(stage,names,args.compare)


if __name__=='__main__':
    main()
