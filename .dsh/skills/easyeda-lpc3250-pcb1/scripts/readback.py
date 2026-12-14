"""Read-only verification via the local EasyEDA API bridge. No open/save/rebuild calls."""
import argparse,sys,urllib.request,urllib.error,json,re
from pcb1 import Path,serial,check,save,sha,kind,manifest,native_audit,audit

def execute(args):
    manifest()
    check(49620<=args.port<=49629,'Bridge 端口范围为 49620…49629')
    check(all(re.fullmatch('[A-Za-z0-9_-]{8,96}',s) for s in [args.project,args.pcb,args.window]),'标识格式不符')
    base='http://127.0.0.1:'+str(args.port)
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self,*a,**k):raise ValueError('禁止转发本地请求')
    opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect())
    def get(url,data=None):
        req=urllib.request.Request(base+url,headers={'Content-Type':'application/json'},data=serial(data).encode() if data else None)
        try:
            with opener.open(req,timeout=100)as res:return json.load(res)
        except urllib.error.HTTPError as err:
            message=err.read(512).decode('utf8',errors='replace')
            raise ValueError('Bridge HTTP '+str(err.code)+' '+message[:250]) from None
    health=get('/health')
    check(health.get('service')=='easyeda-bridge' and health.get('edaConnected'),'本机桥接服务未连接')
    check(any(v.get('windowId')==args.window and v.get('connected')for v in get('/eda-windows')['windows']),'窗口未连接')
    code="""const guard=async()=>{
      const p=await eda.dmt_Project.getCurrentProjectInfo();
      const d=await eda.dmt_SelectControl.getCurrentDocumentInfo();
      if(p?.uuid!==%s||d?.parentProjectUuid!==p?.uuid||d?.documentType!==3||d?.uuid!==%s)throw Error("PCB or project changed");
      const bs=await eda.dmt_Board.getAllBoardsInfo();
      if(!bs.some(b=>b.name==='CPU'&&b.pcb?.uuid===d.uuid&&b.pcb.name==='PCB1'))throw Error("Expected CPU / PCB1");
    };
    await guard();
    const api=eda.pcb_Drc, file=eda.sys_FileManager;
    const first=await file.getDocumentSource();
    const cfg=await api.getCurrentRuleConfiguration(), net=await api.getNetRules();
    const stack=await eda.pcb_Layer.getStackup(), groups=await api.getAllPadPairGroups(), lengths={};
    for(const g of groups)lengths[g.name]=await api.getPadPairGroupMinWireLength(g.name);
    await guard();
    const ok=await api.check(true,false,false),issues=await api.check(true,false,true);
    await guard();
    const source=await file.getDocumentSource();
    // The API issues a fresh client id, updateTime and version for each export.
    const head=s=>JSON.parse(s.split('\\n',1)[0].split('||')[1].replace(/\\|+$/,''));
    if(head(source).uuid!==head(first).uuid||head(source).docType!=='PCB'||source.slice(source.indexOf('\\n'))!==first.slice(first.indexOf('\\n')))throw Error("Document changed during capture");
    return {source,ok,issues,cfg,net,stack,groups,lengths};"""%(serial(args.project),serial(args.pcb))
    response=get('/execute',{'code':code,'windowId':args.window})
    check(response.get('success') and response.get('windowId')==args.window,'桥接调用失败或返回窗口不符 '+str(response.get('error',''))[:140])
    d=response['result'];raw=d.pop('source')
    check(kind(raw)==('PCB',args.pcb),'PCB 文档头不匹配')
    buf=raw.replace('\r\n','\n').replace('\n','\r\n').encode('utf8')
    d.update(pcb=args.pcb,project=args.project,source_sha256=sha(buf))
    args.out.mkdir(parents=True,exist_ok=False)
    path=args.out/'live.source'
    path.write_bytes(buf);save(args.out/'native.json',d)
    r=audit(path)
    save(args.out/'observed.json',r)
    r['native_drc']=native_audit(d)
    save(args.out/'observed.json',r)
    print(serial(dict(matched=r['ok'],changed=list(r['delta']),**r['native_drc'])))
    return 0 if r['ok'] else 1

if __name__=='__main__':
    for fd in (sys.stdout,sys.stderr):fd.reconfigure(encoding='utf-8')
    p=argparse.ArgumentParser()
    for key in ('window','project','pcb'):p.add_argument('--'+key,required=True)
    p.add_argument('--out',type=Path,required=True);p.add_argument('--port',type=int,default=49620)
    try:sys.exit(execute(p.parse_args()))
    except (ValueError,KeyError,OSError,TypeError)as e:print('只读采集失败 | '+str(e),file=sys.stderr);sys.exit(2)
