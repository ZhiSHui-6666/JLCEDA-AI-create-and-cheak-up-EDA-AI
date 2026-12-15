"""Generate public examples from synthetic primitives only, without reading private archives."""
import hashlib
import json
from learn import LIB, board_card, browser, save
from lib.easyeda_archive import new_board
from lib.sch_archive import module_card


def build_demo(folder):
    folder.mkdir(parents=True, exist_ok=True)
    family='信号指示模块'
    chip='LED · 演示'
    specs=[
        ('J1','输入接口',100,190,0,[['1','IN'],['2','GND']]),
        ('R1','串联电阻',240,210,0,[['1','IN'],['2','LED_A']]),
        ('D1','LED',390,165,90,[['1','LED_A'],['2','GND']])
    ]
    b=new_board(family)
    b.update(unit='mil',layers={1:'顶层',2:'底层'},nets=['IN','LED_A','GND'],unmatchedPadNets=0)
    parts=[]
    for ref,model,x,y,angle,pins in specs:
        b['components'].append(dict(ref=ref,model=model,value='',footprint='演示占位',layer=1,
                                    x=x*2,y=y*2,angle=angle,pins=pins,locked=False))
        parts.append(dict(key=ref,ref=ref,symbol=model,model=model,pos=[x,y],angle=angle,mirror=False,value='',
                          labels=[dict(field='Designator',text=ref,offset=[-8,30],angle=0)]))
    b['paths']=[['IN',1,200,380,240,420,8,0],['IN',1,240,420,480,420,8,0],
                ['LED_A',1,480,420,690,420,8,0],['LED_A',1,690,420,780,330,8,0]]
    page=dict(doc='demo-led',unit='10mil',yTransform=1,parts=parts,flags=[],notes=[],labels=[],
              frames=[[[35,60],[465,60],[465,300],[35,300],[35,60]]],
              wires=[dict(net='IN',segments=[[125,210,220,210]]),
                     dict(net='LED_A',segments=[[260,210,390,210],[390,210,390,185]]),
                     dict(net='GND',segments=[[125,170,150,170],[150,170,150,110],[150,110,390,110],[390,110,390,145]])])
    sha=hashlib.sha256(json.dumps([b,page],sort_keys=True).encode()).hexdigest()
    pcb=board_card(sha,'demo-led',b,[family],folder)
    pcb.update(title=family+' · 演示布局',family=family,chip=chip,variant='演示布局',
               cautions=['合成示例，仅演示几何与检索，不提供生产参数。'],evidence='synthetic',topics=[])
    save(folder,pcb['id']+'.json',{**b,'title':pcb['title']})
    sch=module_card(page,sha,family,chip,{})
    sch.update(family=family,title=family+' · 版式 01',evidence='synthetic',chips=['LED'])
    save(folder,sch['id']+'.json',page)
    db=dict(schema=2,boards=[pcb],schematics=[sch],documents=[],incomplete=[],sources={sha:dict(kind='synthetic')},
            summary=dict(dataset='公开合成示例',modules=1,boards=1,schematicPages=1,schematicModules=1,distinctLayouts=1))
    browser(folder,db)
    for name in ('catalog.html','schematics.html'):
        html=folder/name
        html.write_text(html.read_text(encoding='utf8').replace('<h1>','<h1>合成演示 · '),encoding='utf8')
    save(folder,'index.json',db)
    return db


if __name__=='__main__':
    print(build_demo(LIB/'demo')['summary'])
