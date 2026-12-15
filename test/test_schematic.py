import json
import tempfile
import unittest
from collections import Counter
from pathlib import Path
from zipfile import ZipFile

from lib.easyeda_archive import read_archive
from lib.sch_archive import extract, module_card
from tools.learn import LIB, build


def event(kind, identifier, value, ticket=1):
    return json.dumps(dict(type=kind, id=identifier, ticket=ticket))+'||'+(
        json.dumps(value) if value is not None else '')+'|\n'


class SchematicTest(unittest.TestCase):
    def test_formats_axes_tickets_and_naming(self):
        with tempfile.TemporaryDirectory() as tmp, tempfile.TemporaryDirectory() as out:
            folder=Path(tmp)
            with ZipFile(folder/'private-design.epro','w') as z:
                z.writestr('project.json',json.dumps({'schematics':{'group':{'sheets':[
                    dict(id=1,uuid='sheetkey',name='private-sheet')]}}}))
                z.writestr('SHEET/group/1.esch','\n'.join(json.dumps(v) for v in [
                    ['COMPONENT','a','CHIP.1',100,80,90,1,{},0],
                    ['ATTR','b','a','Designator','U1',0,1,116,90,0],
                    ['WIRE','w',[[10,20,20,20,20,25]]],
                    ['ATTR','c','w','NET','N',0,0,15,20,0],
                    ['RECT','r',0,0,150,120]]))
            with ZipFile(folder/'hidden-project.epro2','w') as z:
                z.writestr('a.epru',event('DOCHEAD','',dict(docType='SCH_PAGE',uuid='sheetkey'))+
                    event('META','m',dict(title='private-sheet'))+
                    event('COMPONENT','a',dict(partId='CHIP.1',x=100,y=-80,rotation=90,isMirror=True))+
                    event('ATTR','b',dict(parentId='a',key='Designator',value='U1',valueVisible=True,x=116,y=-90))+
                    event('COMPONENT','del',dict(x=20,y=-40))+event('COMPONENT','del',None,3)+
                    event('ATTR','c',dict(parentId='w',key='NET',value='N'))+
                    event('LINE','s1',dict(lineGroup='w',startX=20,startY=-20,endX=10,endY=-20))+
                    event('LINE','s2',dict(lineGroup='w',startX=20,startY=-20,endX=20,endY=-25))+
                    event('RECT','r',dict(dotX1=0,dotY1=0,dotX2=150,dotY2=-120)))
            layouts=[]
            for f in folder.iterdir():
                read_archive(f,layouts)
            self.assertEqual(layouts[0]['parts'],layouts[1]['parts'])
            for p in layouts:
                self.assertFalse(p['flags'])
                part=p['parts'][0]
                self.assertEqual(part['pos'],[100,80])
                self.assertEqual(part['angle'],90)
                self.assertTrue(part['mirror'])
                self.assertEqual(part['labels'][0]['offset'],[16,10])
                self.assertEqual(len(p['wires'][0]['segments']),2)
                self.assertEqual(p['frames'][0][0],p['frames'][0][-1])
            db=build(folder,Path(out))
            self.assertEqual(db['summary']['schematicPages'],2)
            self.assertEqual(db['summary']['distinctLayouts'],1)
            self.assertFalse(db['incomplete'])
            for f in Path(out).iterdir():
                raw=f.read_text(encoding='utf8')
                for name in ['private-sheet','private-design','hidden-project','sourceTitle']:
                    self.assertNotIn(name,raw)
            self.assertEqual(build(folder,Path(out)),db)

    def test_multi_unit_and_identity_mismatch(self):
        rows=[]
        for i in ('2','1'):
            rows.append(('COMPONENT',i,dict(partId='MCU.'+i,x=50,y=-80,
                attrs={'Device':'wrong','Designator':'U1','Symbol':'new'})))
        p=extract('uid',rows,{'wrong':{'title':'bad','attributes':{'Designator':'C?','Symbol':'old'}}},-1)
        self.assertEqual([v['key'] for v in p['parts']],['U1#1','U1#2'])
        self.assertEqual(p['parts'][0]['symbol'],'MCU.1')
        self.assertTrue(all(not v['model'] and v['identityConflict'] for v in p['parts']))
        self.assertEqual(module_card(p,'sha','测试模块','chip',{})['conflicts'],['U1#1','U1#2'])

    def test_bad_geometry_is_missing(self):
        with self.assertRaises(ValueError):
            extract('uid',[('COMPONENT','a',{'x':None,'y':100})],{},1)
        with self.assertRaises(ValueError):
            extract('uid',[('WIRE','w',{'paths':[[1,2,3]]})],{},1)


@unittest.skipUnless((LIB/'local/index.json').is_file(),'未建立本机库')
class LocalSchematicTest(unittest.TestCase):
    def test_geometry_integrity_and_names(self):
        root=LIB/'local'
        db=json.loads((root/'index.json').read_text(encoding='utf8'))
        pages=db['schematics']
        self.assertEqual(len(pages),db['summary']['schematicPages'])
        self.assertEqual(len({r['content'] for r in pages}),db['summary']['distinctLayouts'])
        self.assertEqual(len({r['family'] for r in pages}),db['summary']['schematicModules'])
        self.assertTrue(all('模块' in d['title'] for d in db['documents']))
        self.assertTrue(all('paths' not in v for v in db['sources'].values()))
        for r in pages:
            p=json.loads((root/(r['id']+'.json')).read_text(encoding='utf8'))
            self.assertNotIn('sourceTitle',r)
            self.assertNotIn('sourceTitle',p)
            self.assertEqual(r['doc'],p['doc'])
            self.assertIn(r['sha256'],db['sources'])
            self.assertTrue(r['family'].endswith('模块'))
            self.assertTrue(r['title'].startswith(r['family']+' · 版式 '))
            self.assertEqual(len(set(c['key'] for c in p['parts'])),r['stats']['parts'])
            self.assertEqual(sum(len(w['segments']) for w in p['wires']),r['stats']['segments'])
            self.assertEqual(len(p['flags']),r['stats']['flags'])
            self.assertEqual(p['unit'],'10mil')
            self.assertEqual(p['yTransform'],1 if db['sources'][r['sha256']]['kind']=='.epro' else -1)
        aliases=Counter(r['title'] for r in pages)
        self.assertEqual(len(aliases),len(set((p['family'],p['content']) for p in pages)))
