"""Build and test a deterministic source-only release from an explicit file list."""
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
SINGLE={'LICENSE','.gitignore','.gitattributes'}
DENY={'local','.git','projects','pcb设计基础','node_modules','dist','__pycache__','_tmp','_artifacts','output','power'}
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
            or p.name=='config.local.json' or (p.suffix not in ALLOWED and name not in SINGLE)):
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
        if name.endswith('.json'):
            obj=json.loads(data)
            if name=='config.example.json' and (set(obj)!={'port','projectPath','sessionId','projectId','documentId'}
                   or any(v for k,v in obj.items() if k!='port')):
                raise ValueError('示例配置含本机信息')
        if name.endswith(('.cmd','.bat')):
            data=data.replace('\n','\r\n')
        files[name]=data.encode('utf8')
    for required in [MANIFEST,'AGENTS.md','LICENSE','README.md','.gitignore','package.json','config.example.json',
                     '.dsh/skills/easyeda-design/SKILL.md','tools/sch-layout.mjs','tools/package_github.py']:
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
            info=ZipInfo(name,date_time=(2026,12,15,0,0,0))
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
            raise RuntimeError(' '.join(args)+'\n'+result.stdout[-3000:]+result.stderr[-2000:])
        return result.stdout+result.stderr
    py=[sys.executable,'-B','-X','utf8']
    # The shipped demo must be completely reproducible without opening a real project.
    run(*py,'tools/build_demo.py')
    if collect(workspace)!=files:raise ValueError('合成示例与脚本不一致')
    summary=json.loads(run('node','tools/knowledge.mjs','summary'))
    if summary.get('dataset')!='公开合成示例':raise ValueError('公开包默认数据集错误')
    report=json.loads(run('node','tools/sch-layout.mjs','plan','examples/sch-quickstart.json',
                          '--out','_artifacts/plan.json','--svg','_artifacts/preview.svg'))
    if not report.get('ok'):raise ValueError('独立演示未通过')
    run('node','tools/sch-layout.mjs','check','_artifacts/plan.json')
    signal=['--intent','examples/sch-signal-intent.json']
    route=json.loads(run('node','tools/sch-layout.mjs','plan','examples/sch-signal.json',*signal,
                         '--out','_artifacts/signal.json','--svg','_artifacts/signal.svg'))
    if not route.get('ok') or route.get('signalGroups')!=4:raise ValueError('信号链演示失败')
    run('node','tools/sch-layout.mjs','check','_artifacts/signal.json',*signal)
    stack=json.loads(run('node','tools/pcb-plan.mjs','stack','examples/pcb-stack.json'))
    if stack.get('layers')!=2 or stack.get('status')!='OK':raise ValueError('PCB 层数决策演示失败')
    print(run('node','--test','--test-reporter=spec')[-260:])
    print(run(*py,'-m','unittest','discover','-s','test','-p','test_*.py').strip())


def main():
    files=collect(ROOT)
    version=json.loads(files['package.json'])['version']
    if not re.fullmatch(r'\d+\.\d+\.\d+',version):raise ValueError('版本格式无效')
    dest=ROOT/'dist'
    if dest.resolve()!=dest:raise ValueError('输出路径不能是链接')
    dest.mkdir(exist_ok=True)
    target=dest/f'cli-eda-{version}-github.zip'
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
