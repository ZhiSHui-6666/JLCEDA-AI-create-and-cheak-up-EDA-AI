"""Build a private, content-addressed index from local EasyEDA archives and reference documents."""
import argparse
from collections import defaultdict
import hashlib
import json
from pathlib import Path
import re
import sys
from xml.etree import ElementTree
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from lib.easyeda_archive import read_archive, metrics, LIMIT
from lib.sch_archive import module_card
from lib.case_profile import profile

LIB = ROOT / '.dsh/knowledge'
TOPICS = json.loads((LIB/'topics.json').read_text(encoding='utf8'))
FORMATS = {'.pdf', '.docx', '.pptx', '.png'}
MODULES = json.loads((LIB/'modules.json').read_text(encoding='utf8'))
DOC_NAMES = json.loads((LIB/'reference-names.json').read_text(encoding='utf8'))
SCH_MODULES = json.loads((LIB/'schematic-modules.json').read_text(encoding='utf8'))
SCH_NAMES = {key:name for name,ids in SCH_MODULES.items() for key in ids}
if len(SCH_NAMES)!=sum(map(len,SCH_MODULES.values())):
    raise ValueError('原理图版式重复归类')


def module_label(case, components):
    for module in MODULES:
        if case in module['versions']:
            return module['name'], module['chip'], module['versions'][case]
    # New imports stay searchable without treating an archive filename as a function.
    candidates = [c for c in components if c['model'] and re.match(r'^(U|IC|CPU|MCU)\d', c['ref'], re.I)]
    main = max(candidates, key=lambda c:len(c['pins']), default=None)
    return '待分类模块', main['model'] if main else '待核型号', f"{len(components)} 个器件"


def file_hash(f):
    h = hashlib.sha256()
    with f.open('rb') as stream:
        for chunk in iter(lambda:stream.read(1024*1024), b''):
            h.update(chunk)
    return h.hexdigest()


def save(folder, name, data):
    path = folder/name
    raw = json.dumps(data, ensure_ascii=False, allow_nan=False, sort_keys=True, separators=(',',':'))
    tmp = path.with_suffix(path.suffix + '.tmp')
    tmp.write_text(raw+'\n', encoding='utf8')
    tmp.replace(path)


def doc_text(file):
    kind = file.suffix.lower()
    if kind == '.pdf':
        from pypdf import PdfReader
        return [page.extract_text() or '' for page in PdfReader(file).pages]
    if kind == '.png':
        return ['']
    with ZipFile(file) as z:
        if sum(i.file_size for i in z.infolist()) > LIMIT:
            raise ValueError('文档过大')
        if kind == '.pptx':
            names = sorted((n for n in z.namelist() if re.fullmatch(r'ppt/slides/slide\d+\.xml',n)),
                           key=lambda n:int(re.search(r'\d+',n)[0]))
        else:
            names = ['word/document.xml']
        return [' '.join(e.text or '' for e in ElementTree.fromstring(z.read(n)).iter()
                         if e.tag.endswith('}t')) for n in names]


def zip_coverage(file, known):
    with ZipFile(file) as z:
        if sum(i.file_size for i in z.infolist()) > LIMIT:
            raise ValueError('压缩包过大')
        extra = [i.filename for i in z.infolist() if not i.is_dir()
                 and hashlib.sha256(z.read(i)).hexdigest() not in known]
    if extra:
        raise ValueError(f'另有 {len(extra)} 个未展开条目，请先独立核对')
    return '归档内容已按 SHA-256 对应至散件'


def board_card(sha, uid, b, pages, folder):
    stats = metrics(b)
    # Identity includes the archive hash: different projects may reuse the same PCB UUID.
    case = sha[:10]+'-'+hashlib.sha256(uid.encode()).hexdigest()[:8]
    family, chip, variant = module_label(case,b['components'])
    title = f'{family} · {variant}'
    chips = sorted(set(c['model'] for c in b['components']
                       if re.match(r'^(U|IC|CPU|MCU)\d',c['ref'],re.I) and c['model']))
    related = [k for k,t in TOPICS.items() if any(w.lower() in (title+' '+chip+' '+' '.join(chips)).lower()
                                                  for w in t['match'])]
    cautions = []
    if not stats['routedNets']:
        cautions.append('未见带网铜层线弧，仅作拓扑或练习输入，器件可能还在板外')
    else:
        cautions.append('存在带网走线，完整度、DRC 和打样均未验证')
    if b['unmatchedPadNets']:
        cautions.append('存在无所属元件的焊盘网络，逐脚信息不全')
    same_net = [c['ref'] for c in b['components'] if re.fullmatch(r'[RCL]\d+', c['ref'])
                and len(c['pins']) == 2 and c['pins'][0][1] and c['pins'][0][1] == c['pins'][1][1]]
    if same_net:
        cautions.append('两端同网待核，复用前对照原理图和实库脚号：' + '、'.join(same_net))
    if sha.startswith('2113f249'):
        cautions.append('此模块使用 MT9700，不能直接替代 3.3 V 稳压方案')
    if sha.startswith('5b7131a1'):
        cautions.append('请核对实际启用层和目标叠层')
    if any('SY8088IAAC' in name for name in chips):
        cautions.append('本板 SY8088IAAC 与默认模块 SY8088AAC 料号不同，需分别核对')
    if sha.startswith('7d5d7862') and not chips:
        cautions.append('练习版未见 U21，不与参考版逐件等同')
    fingerprint = hashlib.sha256(json.dumps({k:v for k,v in b.items() if k!='title'},
                                             sort_keys=True,ensure_ascii=False).encode()).hexdigest()
    save(folder,case+'.json',{**b, 'title':title})
    return dict(id=case, family=family, title=title, chip=chip, variant=variant,
                doc=uid, sha256=sha, content=fingerprint,
                stats=stats, profile=profile(b), chips=chips, topics=related, cautions=cautions, sheets=pages,
                netNames=b['nets'], evidence='source-only')


def browser(folder, catalog):
    cards = []
    for row in catalog['boards']:
        data = json.loads((folder/(row['id']+'.json')).read_text(encoding='utf8'))
        # Do not embed raw archive metadata, author IDs, macros or documentation text.
        cards.append({**row,
                      **{k:data[k] for k in ('components','paths','vias','nets','layers')}})
    render(folder,'catalog',cards)
    unique={}
    for r in catalog['schematics']:
        key=(r['family'],r['content'])
        if key in unique:
            unique[key]['copies']+=1
            continue
        data=json.loads((folder/(r['id']+'.json')).read_text(encoding='utf8'))
        unique[key]={**r,'copies':1,**{k:data[k] for k in ('parts','wires','flags','labels','frames')}}
    render(folder,'schematics',list(unique.values()))


def render(folder,name,cards):
    blob = json.dumps(cards,ensure_ascii=False,separators=(',',':')).replace('<',r'\u003c')
    template = (LIB/(name+'.template.html')).read_text(encoding='utf8')
    temp = folder/(name+'.html.tmp')
    temp.write_text(template.replace('<!--CASES-->',blob),encoding='utf8')
    temp.replace(folder/(name+'.html'))


def build(source, folder):
    source = source.resolve()
    folder = folder.resolve()
    if folder.is_relative_to(source):
        raise ValueError('输出目录不能位于原始资料目录内')
    if not source.is_dir():
        raise ValueError('找不到资料目录')
    files = defaultdict(list)
    for f in sorted(source.rglob('*')):
        if f.is_file() and not f.is_symlink() and f.resolve()==f.absolute() and f.stat().st_nlink==1:
            files[file_hash(f)].append(f)
    if not files:
        raise ValueError('目录为空，保留旧索引')
    folder.mkdir(parents=True,exist_ok=True)
    catalog = dict(schema=2, sources={}, boards=[], schematics=[], documents=[], incomplete=[])
    for digest, group in sorted(files.items()):
        f = min(group,key=lambda p:(len(str(p)),str(p)))
        kind = f.suffix.lower()
        src = dict(copies=len(group),kind=kind)
        catalog['sources'][digest] = src
        try:
            if kind in ('.epro','.epro2') or f.name.endswith('.pcb-snapshot.json'):
                layouts = []
                _, boards = read_archive(f,layouts)
                if not boards and not layouts:
                    raise ValueError('未读取到 PCB 或原理图文档')
                family,chip = '待分类模块','待核型号'
                page_modules=[]
                for uid,b in boards:
                    card=board_card(digest,uid,b,page_modules,folder)
                    catalog['boards'].append(card)
                    family,chip=card['family'],card['chip']
                for page in layouts:
                    card=module_card(page,digest,family,chip,SCH_NAMES)
                    page_modules.append(card['family'])
                    save(folder,card['id']+'.json',page)
                    catalog['schematics'].append(card)
                src['schematicPages']=len(layouts)
                src['status'] = '已提取 PCB' if boards else '已提取原理图'
            elif kind in FORMATS:
                name = digest[:12]+'.pages.json'
                cached = folder/name
                if cached.exists():
                    pages = json.loads(cached.read_text(encoding='utf8'))
                else:
                    pages = [re.sub(r'\s+',' ',s).strip() for s in doc_text(f)]
                    save(folder,name,pages)
                catalog['documents'].append(dict(id=digest[:12],title=DOC_NAMES.get(digest[:12],'待分类模块 · 资料 '+digest[:8]),sha256=digest,
                                                 pages=len(pages), textPages=sum(bool(t) for t in pages),
                                                 unit={'.docx':'文档','.pptx':'幻灯片','.png':'图片'}.get(kind,'页')))
                src['status'] = '资料索引'
            elif kind == '.zip':
                src['status'] = zip_coverage(f,files)
            # The supplied 7z was inventoried separately. Never unpack unknown 7z files.
            elif kind == '.7z' and digest.startswith('7490271a5de8') and all(
                    any(h.startswith(member) for h in files) for member in ('d56bb1f75e2e','45c239a09393')):
                src['status'] = '已核对本批命名规范压缩包目录，两份散件单独索引'
            elif kind == '.json' and f.stem == '快捷键':
                src['status'] = '编辑器快捷键，不导入设计规则'
            else:
                raise ValueError('未支持的文件类型')
        except Exception as exc:
            src['status'] = 'incomplete'
            catalog['incomplete'].append(dict(source=digest[:12],error=str(exc).replace(str(f),'原件').replace(f.name,'原件')[:240]))
    ids = [b['id'] for b in catalog['boards']]
    if len(set(ids)) != len(ids):
        raise ValueError('案例编号冲突')
    order = {case:i for i,case in enumerate(case for module in MODULES for case in module['versions'])}
    catalog['boards'].sort(key=lambda r:order.get(r['id'],len(order)))
    sources = catalog['sources']
    schematics=catalog['schematics']
    if len({r['id'] for r in schematics})!=len(schematics):
        raise ValueError('原理图页编号冲突')
    schematics.sort(key=lambda r:(r['family'],r['projectModule'],r['id']))
    versions=defaultdict(dict)
    for row in schematics:
        variants=versions[row['family']]
        n=variants.setdefault(row['content'],len(variants)+1)
        row['title']=f"{row['family']} · 版式 {n:02}"
    summary = dict(files=sum(map(len,files.values())), distinct=len(files),
                   modules=len({r['family'] for r in catalog['boards']}),
                   projects=sum('schematicPages' in s for s in sources.values()),
                   schematicProjects=sum(bool(s.get('schematicPages')) for s in sources.values()),
                   schematicPages=len(schematics),schematicModules=len(versions),
                   distinctLayouts=len({r['content'] for r in schematics}),
                   schematicParts=sum(r['stats']['parts'] for r in schematics),
                   schematicSegments=sum(r['stats']['segments'] for r in schematics),
                   boards=len(ids), routed=sum(b['stats']['routedNets']>0 for b in catalog['boards']),
                   distinctBoards=len(set(b['content'] for b in catalog['boards'])),
                   documents=len(catalog['documents']),incomplete=len(catalog['incomplete']))
    catalog['summary'] = summary
    browser(folder,catalog)
    save(folder,'index.json',catalog)
    return catalog


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source',type=Path,nargs='?',default=ROOT/'PCB设计基础')
    args = parser.parse_args()
    base=args.source.absolute()
    if (base.resolve()!=base or base==Path(base.anchor) or base==ROOT or
            (LIB/'local').resolve()!=LIB/'local' or base.is_relative_to(LIB)):
        parser.error('请指定获准建库的资料文件夹，不能使用盘符根目录、工具目录或链接')
    index = build(base, LIB/'local')
    print(json.dumps(index['summary'],ensure_ascii=False))
    for row in index['incomplete']:
        print(row,file=sys.stderr)
    sys.exit(2 if index['incomplete'] else 0)
