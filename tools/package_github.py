"""Build and verify a deterministic release with reviewed public module data."""
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

ROOT=Path(__file__).resolve().parents[1]
MANIFEST='tools/github-files.json'
ALLOWED={'.md','.py','.mjs','.html','.json','.bat','.cmd'}
SINGLE={'.github/workflows/check.yml','LICENSE','.gitignore','.gitattributes'}
DENY={'local','.git','projects','work','pcb设计基础','node_modules','dist','__pycache__','_tmp','_artifacts','output','power'}
LEAKS=[
    re.compile(r'(?i)[a-z]:[\\/]+(?:users|wechaat|documents and settings)[\\/]'),
    re.compile(r'wxid_[a-z0-9]{6,}',re.I),
    re.compile(r'-----BEGIN (?:RSA |OPENSSH |EC )?PRIVATE KEY-----'),
    re.compile(r'\b(?:gh[pousr]_[a-zA-Z0-9]{30,}|github_pat_[a-zA-Z0-9_]{35,}|sk-[A-Za-z0-9_-]{32,})\b'),
    re.compile(r'(?i)(?:token|password|secret|api[_-]?key)["\']?\s*[:=]\s*["\'][\w./+=-]{24,}["\']'),
]


def checked_path(root,name):
    p=PurePosixPath(name)
    if (not p.parts or p.is_absolute() or p.as_posix()!=name or '..' in p.parts or '\\' in name
            or ':' in name or any(v.casefold() in DENY or v.lower().startswith('.env') for v in p.parts)
            or p.name.casefold()=='config.local.json' or p.name.casefold().startswith('.eda-scope') or (p.suffix not in ALLOWED and name not in SINGLE)):
        raise ValueError('不允许的发布路径 '+name)
    file=root/name
    if not file.is_file() or file.resolve()!=file.absolute() or not file.resolve().is_relative_to(root.resolve()):
        raise ValueError('缺失文件或存在链接 '+name)
    return file


def collect(root):
    names=json.loads((root/MANIFEST).read_text(encoding='utf8'))
    if not isinstance(names,list) or len({n.casefold() for n in names})!=len(names):
        raise ValueError('清单格式错误或路径重复')
    files={}
    for name in sorted(names):
        path=checked_path(root,name)
        data=path.read_text(encoding='utf-8-sig')
        if '\0' in data or any(rule.search(data) for rule in LEAKS):
            raise ValueError('请检查疑似私密字段或二进制内容 '+name)
        if name.endswith('/SKILL.md'):
            match=re.match(r'^---\nname: ([a-z0-9]+(?:-[a-z0-9]+)*)\ndescription: ([^<>\n]+)\n---\n',data)
            if (not match or match[1]!=path.parent.name or len(match[1])>64 or
                    not match[2].strip() or len(match[2])>1024 or ': ' in match[2]):
                raise ValueError('技能名称或说明无效 '+name)
        if name.endswith('.json'):
            obj=json.loads(data)
            if name=='config.example.json' and (set(obj)!={'port','projectPath','sessionId','projectId','documentId'}
                   or any(v for k,v in obj.items() if k!='port')):
                raise ValueError('示例配置含本机信息')
        if name.endswith(('.cmd','.bat')):
            data=data.replace('\n','\r\n')
        files[name]=data.encode('utf8')
    for required in [MANIFEST,'AGENTS.md','LICENSE','README.md','CHANGELOG.md','.gitignore','package.json','config.example.json',
                     '.dsh/skills/easyeda-design/SKILL.md','tools/sch-layout.mjs','tools/package_github.py','tools/workspace.mjs','lib/workspace.mjs','lib/live-scope.mjs','docs/release-2.7.md','test/release-27.test.mjs',
                     'docs/release-3.0.md','docs/pcb-joint.md','test/release-30.test.mjs',
                     '.dsh/knowledge/routing/cases.json',
                     '.dsh/knowledge/specialists/bga.json',
                     '.dsh/knowledge/specialists/bus.json',
                     '.dsh/knowledge/specialists/copper.json',
                     '.dsh/knowledge/specialists/layers.json',
                     '.dsh/knowledge/specialists/placement.json',
                     '.dsh/knowledge/specialists/process.json',
                     '.dsh/knowledge/specialists/repair.json',
                     '.dsh/knowledge/specialists/schematic.json',
                     'docs/release-4.2.md',
                     'docs/project-flow.md','lib/pages.mjs','lib/project-flow.mjs','lib/pcb-sync.mjs','tools/project-create.mjs','tools/pcb-sync.mjs','test/flow-431.test.mjs',
                     'lib/part-model.mjs','docs/parts-3d.md','test/part-model.test.mjs','lib/design-audit.mjs','lib/stack-goal.mjs','lib/stack-control.mjs','lib/placement-review.mjs','lib/label-repair.mjs','tools/design.mjs','test/release-44.test.mjs','test/test_release44.py','docs/release-4.4.md',
                     'lib/task.mjs','lib/route-recovery.mjs','docs/release-4.3.md','test/router-43.test.mjs','test/task-43.test.mjs',
                     'docs/specialists.md',
                     'lib/router-library.mjs',
                     'lib/specialist-hashes.mjs',
                     'test/router-42.test.mjs',
                     'docs/release-4.1.md',
                     'docs/route-engine.md',
                     'lib/router-geometry.mjs',
                     'lib/router-global.mjs',
                     'lib/router-negotiate.mjs',
                     'lib/router-engine.mjs',
                     'lib/router-search.mjs',
                     'lib/router-cases.mjs',
                     'test/router-41.test.mjs',
                     'tools/route-engine.mjs',
                     'CONSTITUTION.md','UPGRADE.md','docs/release-4.0.md','lib/pcb-outline.mjs',
                     'lib/policy.mjs','tools/policy.mjs','tools/metrics.mjs','.github/workflows/check.yml',
                     'policy/rules.json','policy/priorities.json','policy/recovery.json','policy/exceptions.json',
                     'policy/reviewed.json','test/autonomy.test.mjs','docs/continuous.md','lib/autonomy.mjs','test/continuous.test.mjs','test/performance.test.mjs',
                     'test/regression-40.test.mjs','test/policy.test.mjs',
                     'lib/pcb-priority.mjs','lib/pcb-joint.mjs','lib/pcb-readback.mjs',
                     'docs/release-2.9.md','docs/pcb-routing-plan.md','test/release-29.test.mjs','lib/case_profile.py',
                     'lib/pcb-routing-plan.mjs','test/test_case_profile.py',
                     'docs/release-2.8.md','tools/build-copper.mjs','tools/pcb-copper.mjs','test/release-28.test.mjs',
                     '.dsh/knowledge/copper/cases.json','.dsh/knowledge/copper/rules.json','.dsh/knowledge/copper/counterexamples.json']:
        if required not in files:raise ValueError('发布清单缺少 '+required)
    for name,raw in files.items():
        if not name.endswith('.md'):continue
        for link in re.findall(r'\]\(([^)\n]+)\)',raw.decode()):
            if link.startswith(('https://','http://','#')):continue
            target=(root/name).parent/link.split('#')[0]
            if target.resolve().relative_to(root).as_posix() not in files:
                raise ValueError(f'发布包缺少链接目标 {name} {link}')
    return files


def archive(files,path):
    with ZipFile(path,'w',compression=ZIP_DEFLATED,compresslevel=9) as z:
        for name,content in files.items():
            info=ZipInfo(name,date_time=(2026,12,18,0,0,0))
            info.create_system=3
            info.external_attr=0o100644<<16
            z.writestr(info,content,compress_type=ZIP_DEFLATED,compresslevel=9)


def verify(files,path,workspace):
    with ZipFile(path) as z:
        if z.namelist()!=list(files) or z.testzip() is not None:raise ValueError('ZIP 清单或 CRC 错误')
        for name,data in files.items():
            if z.read(name)!=data:raise ValueError('文件内容与源码不符 '+name)
        z.extractall(workspace)
    if collect(workspace)!=files:raise ValueError('解压后清单校验失败')
    def run(*args):
        result=subprocess.run(args,cwd=workspace,capture_output=True,encoding='utf8',errors='replace',timeout=180)
        if result.returncode:
            raise RuntimeError(' '.join(args)+'\n'+result.stdout[-6000:]+result.stderr[-2000:])
        return result.stdout+result.stderr
    py=[sys.executable,'-B','-X','utf8']
    # The shipped demo must be completely reproducible without opening a real project.
    run('node','tools/policy.mjs','check')
    run(*py,'tools/build_demo.py')
    run('node','tools/build-copper.mjs','--check')
    copper=['node','tools/pcb-copper.mjs']
    if not json.loads(run(*copper,'cases','--role','power'))['items']:
        raise ValueError('公开铺铜案例检索失败')
    for step in ['plan','placement']:
        check=json.loads(run(*copper,'check','examples/pcb-copper.json','--stack','examples/pcb-copper-stack.json','--stage',step))
        if check['status']!='OK':raise ValueError('铺铜示例未通过 '+step)
    if collect(workspace)!=files:raise ValueError('合成示例与脚本不一致')
    catalog=json.loads(run('node','tools/route-engine.mjs','library'))
    if catalog['missing'] or len(catalog['counts'])!=8 or sum(catalog['counts'].values())!=410:
        raise ValueError('专项库完整性检查失败')
    run('node','--test','test/router-42.test.mjs')
    summary=json.loads(run('node','tools/knowledge.mjs','summary'))
    if summary.get('dataset')!='公开脱敏模块库' or summary.get('synthetic') or summary.get('documents')!=0:
        raise ValueError('公开包默认数据集错误')
    from export_public_library import run_checks
    run_checks(workspace)
    def route29(mode,board,stack,*args):
        return json.loads(run('node','tools/pcb-work.mjs',mode,'examples/'+board+'.json',
                              '--stack','examples/'+stack+'.json',*args))
    def joint(mode):
        args=['--state','_artifacts/demo/v30.route-state.json']
        if mode=='joint':
            args.extend(['--input','examples/pcb-joint-input.json'])
        return route29(mode,'pcb-joint','pcb-joint-stack',*args)
    if joint('joint').get('count')!=8 or joint('ready')['status']!='OK' or joint('survey')['routing']!='OK':
        raise ValueError('缺时钟或主干联合证据')
    if joint('joint')['status']!='JOINT-ONLY' or joint('next')['net']!='CK_P' or joint('report')['ratlines']!=8:
        raise ValueError('联合预检复用、队列或飞线统计有误')
    engine=['node','tools/route-engine.mjs','solve','examples/pcb-joint.json',
            '--stack','examples/pcb-joint-stack.json','--input','examples/pcb-joint-input.json',
            '--state','_artifacts/demo/engine41.route-state.json']
    solved=json.loads(run(*engine))
    if solved['protocol']!='cli-eda.route/1' or solved['status']!='READY-FOR-REVIEW' or solved['joint']['count']!=8:
        raise ValueError('引擎协议、联合队列或就绪状态不符')
    repeated=json.loads(run(*engine))
    if repeated['work']['searches'] or repeated['work']['reused']!=8:
        raise ValueError('离线重复执行未复用同版证据')
    ledger41=engine[-2:]
    if (route29('survey','pcb-joint','pcb-joint-stack',*ledger41)['routing']!='OK'
        or route29('next','pcb-joint','pcb-joint-stack',*ledger41)['net']!='CK_P'):
        raise ValueError('本地引擎交接单支路失败')
    preview41=json.loads(run('node','tools/route-engine.mjs','next','examples/pcb-joint.json',
                             '--stack','examples/pcb-joint-stack.json',*ledger41))
    if preview41['net']!='CK_P' or preview41['status']!='PREVIEW' or not preview41.get('receipt'):
        raise ValueError('本地引擎未交接可预检的单条凭据')
    escape=route29('escape','pcb-bga','pcb-bga-stack')
    if escape['fanout']['exits'][0]['target']!=16:raise ValueError('球阵逃逸示例不符')
    ledger=['--state','_artifacts/demo/v29.route-state.json']
    probe=[*ledger,'--input','examples/pcb-routing-probe.json']
    def preview(mode,*extra):
        return route29(mode,'pcb-local','pcb-routing-stack',*extra)
    if preview('probe',*probe)['readiness']!='OK' or preview('ready',*ledger)['status']!='OK':
        raise ValueError('代表支路缺同版证据')
    if preview('survey',*ledger)['routing']!='OK' or preview('branch',*probe)['event']!='CACHE':
        raise ValueError('试算未复用')
    if not json.loads(run('node','tools/knowledge.mjs','search','--public','--grade','Q1','--bga'))['matches']:
        raise ValueError('分级检索失败')
    report=json.loads(run('node','tools/sch-layout.mjs','plan','examples/sch-quickstart.json','--demo',
                          '--out','_artifacts/demo/plan.json','--svg','_artifacts/demo/preview.svg'))
    if not report.get('ok'):raise ValueError('独立演示未通过')
    run('node','tools/sch-layout.mjs','check','_artifacts/demo/plan.json')
    signal=['--intent','examples/sch-signal-intent.json']
    route=json.loads(run('node','tools/sch-layout.mjs','plan','examples/sch-signal.json',*signal,
                         '--out','_artifacts/demo/signal.json','--svg','_artifacts/demo/signal.svg'))
    if not route.get('ok') or route.get('signalGroups')!=4:raise ValueError('信号链演示失败')
    run('node','tools/sch-layout.mjs','check','_artifacts/demo/signal.json',*signal)
    stack=json.loads(run('node','tools/pcb-plan.mjs','stack','examples/pcb-stack.json'))
    if stack.get('layers')!=2 or stack.get('status')!='OK':raise ValueError('PCB 层数决策演示失败')
    run('node','tools/pcb-work.mjs','survey','examples/pcb-local.json',
        '--stack','examples/pcb-local-stack.json','--state','_artifacts/demo/test.route-state.json')
    branch=['node','tools/pcb-work.mjs','branch','examples/pcb-local.json',
            '--stack','examples/pcb-local-stack.json','--input','examples/pcb-branch.json',
            '--state','_artifacts/demo/test.route-state.json']
    first,repeat=json.loads(run(*branch)),json.loads(run(*branch))
    if (first.get('status')!='PREVIEW' or not any(q[2]==16 for q in first['points'])
            or not repeat.get('cached') or repeat.get('expanded')!=0):
        raise ValueError('多层通道或跨进程预算复用演示失败')
    stats=json.loads(run('node','tools/pcb-work.mjs','stats','--state','_artifacts/demo/test.route-state.json'))
    if stats['searches']!=1 or stats['reused']!=1 or stats['expanded']!=first['expanded']:
        raise ValueError('搜索计数重复')
    print(run('node','--test','--test-reporter=spec')[-260:])
    print(run(*py,'-m','unittest','discover','-s','test','-p','test_*.py').strip())


def main():
    files=collect(ROOT)
    version=json.loads(files['package.json'])['version']
    if not re.fullmatch(r'\d+\.\d+\.\d+',version):raise ValueError('版本格式无效')
    dest=ROOT/'dist'
    if dest.resolve()!=dest:raise ValueError('输出路径不能是链接')
    dest.mkdir(exist_ok=True)
    target=dest/f'cli-eda-{version}-integrated-github.zip'
    with TemporaryDirectory(dir=dest,prefix='.verify-') as work:
        path=Path(work)/target.name
        archive(files,path)
        verify(files,path,Path(work)/'clean')
        digest=hashlib.sha256(path.read_bytes()).hexdigest()
        path.replace(target)
        target.with_suffix('.zip.sha256').write_text(digest+'  '+target.name+'\n',encoding='ascii')
    print(json.dumps(dict(file=target.name,files=len(files),skills=sum(n.endswith('/SKILL.md') for n in files),
                          bytes=target.stat().st_size,sha256=digest),ensure_ascii=False))


if __name__=='__main__':
    main()
