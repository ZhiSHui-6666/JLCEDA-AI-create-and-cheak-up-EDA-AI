import io
import json
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

from lib.easyeda_archive import log_docs, metrics, read_archive
from tools.learn import LIB, MODULES, TOPICS, build


def record(kind, key, data, ticket=1):
    return json.dumps(dict(type=kind, id=key, ticket=ticket))+'||'+(json.dumps(data) if data else '')+'|\n'


def head(uid, client='a'):
    return record('DOCHEAD', '', dict(docType='PCB',uuid=uid,client=client))


class ArchiveTest(unittest.TestCase):
    def test_module_names(self):
        ids = [key for m in MODULES for key in m['versions']]
        self.assertEqual(len(set(ids)),len(ids))
        self.assertEqual(len(set(m['name'] for m in MODULES)),len(MODULES))
        for module in MODULES:
            self.assertTrue(module['name'].endswith('模块'))
            self.assertEqual(len(set(module['versions'].values())),len(module['versions']))

    def test_tickets_and_deletes(self):
        lines = (head('A','b')+record('META','m',{'title':'old'},3)+
                 record('LINE','w',{'x':2},1)+record('LINE','w',None,2)+
                 head('B')+record('DELETE_DOC','b',{'deleted':True})+
                 head('A','a')+record('META','m',{'title':'kept'},3)+
                 record('META','m',{'title':'earlier'},1))
        self.assertEqual(list(log_docs(io.BytesIO(lines.encode()))),
                         [('PCB','A',[('META','m',{'title':'kept'})])])

    def test_v2_and_v3_same_board(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder=Path(tmp)
            v2=folder/'a.epro'
            with ZipFile(v2,'w') as z:
                z.writestr('project.json','{"pcbs":{"b":"board"}}')
                z.writestr('PCB/b.epcb','\n'.join(json.dumps(row) for row in [
                    ['LAYER',1,'TOP','T',3],['LAYER',15,'SIGNAL','S',0],
                    ['COMPONENT','c',0,1,10,20,90,{},0],
                    ['ATTR','a',0,'c',3,None,None,'Designator','U1'],
                    ['PAD_NET','c','1','GND','p'],['LINE','e',0,'GND',1,3,4,0,0,5,0]]))
            v3=folder/'b.epro2'
            with ZipFile(v3,'w') as z:
                z.writestr('board.epru',head('b')+record('META','m',dict(title='board'))+
                           record('LAYER','a',dict(layerId=1,layerType='TOP',layerName='T',use=True))+
                           record('COMPONENT','c',dict(layerId=1,x=10,y=20,angle=90))+
                           record('ATTR','a',dict(parentId='c',key='Designator',value='U1'))+
                           record('PAD_NET','["PAD_NET","c","1","p"]',dict(padNet='GND'))+
                           record('LINE','e',dict(layerId=1,netName='GND',startX=3,startY=4,endX=0,endY=0,width=5)))
            a=read_archive(v2)[1][0][1]
            self.assertEqual(a,read_archive(v3)[1][0][1])
            self.assertEqual(metrics(a)['straightMil'],5)
            (folder/'copy.epro2').write_bytes(v3.read_bytes())
            with tempfile.TemporaryDirectory() as out:
                d=build(folder,Path(out))
                self.assertEqual(d['summary']['boards'],2)
                self.assertEqual(d['summary']['distinctBoards'],1)
                self.assertEqual(d['summary']['files'],3)
                self.assertEqual(build(folder,Path(out)),d)

    def test_unreadable_not_counted(self):
        with tempfile.TemporaryDirectory() as tmp, tempfile.TemporaryDirectory() as out:
            (Path(tmp)/'broken.epro').write_text('not a board',encoding='utf8')
            d=build(Path(tmp),Path(out))
            self.assertEqual(d['summary']['boards'],0)
            self.assertEqual(len(d['incomplete']),1)

    def test_snapshot_identity_and_pin(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp)/'example.pcb-snapshot.json'
            data = dict(unit='mil',sessionId='s',captured='sample',target=dict(kind='pcb',projectId='p',documentId='b'),
                        stack=dict(layers=[dict(kind='copper',layerId=1,layerName='top')]),
                        Component=[dict(id='a',Designator='R1',Layer=1,X=0,Y=0,Rotation=0,PrimitiveLock=False,
                                        Pads=[dict(primitiveId='p',net='S',padNumber='1')])],
                        Pad=[dict(id='ap')],Line=[],Arc=[],Via=[],Pour=[],Polyline=[])
            p.write_text(json.dumps(data),encoding='utf8')
            b = read_archive(p)[1][0][1]
            self.assertEqual(b['components'][0]['pins'],[['1','S']])
            self.assertEqual(b['freePads'],[])
            data['unit']='mm'
            p.write_text(json.dumps(data),encoding='utf8')
            with self.assertRaises(ValueError):
                read_archive(p)


@unittest.skipUnless((LIB/'local/index.json').is_file(),'尚未生成本地案例库')
class LocalIndexTest(unittest.TestCase):
    def test_board_files(self):
        root=LIB/'local'
        db=json.loads((root/'index.json').read_text(encoding='utf8'))
        self.assertFalse(db['incomplete'])
        self.assertEqual(len({r['id'] for r in db['boards']}),db['summary']['boards'])
        for card in db['boards']:
            b=json.loads((root/(card['id']+'.json')).read_text(encoding='utf8'))
            self.assertEqual(b['title'],card['title'])
            self.assertEqual(card['title'],card['family']+' · '+card['variant'])
            self.assertNotIn('sourceTitle',card)
            self.assertNotIn('paths',db['sources'][card['sha256']])
            self.assertTrue(all(n.endswith('模块') for n in card['sheets']))
            self.assertTrue(card['family'].endswith('模块'))
            b['layers']={int(k):v for k,v in b['layers'].items()}
            self.assertEqual(metrics(b),card['stats'])
            self.assertEqual(card['evidence'],'source-only')
            self.assertIn(card['sha256'],db['sources'])
            self.assertFalse(b['unmatchedPadNets'])
            for c in b['components']:
                self.assertTrue(all(n in b['nets'] or not n for _,n in c['pins']))
            for net,layer,*_ in b['paths']:
                if net:
                    self.assertIn(layer,b['layers'])
                    self.assertIn(net,b['nets'])

    def test_page_locators(self):
        root=LIB/'local'
        db=json.loads((root/'index.json').read_text(encoding='utf8'))
        docs={d['id']:d for d in db['documents']}
        for topic in TOPICS.values():
            for ref in topic['sources']:
                key, pages=ref.split(':')
                if key not in docs:
                    continue
                texts=json.loads((root/(key+'.pages.json')).read_text(encoding='utf8'))
                self.assertEqual(len(texts),docs[key]['pages'])
                for group in pages.split(','):
                    bounds=list(map(int,group.split('-')))
                    self.assertGreaterEqual(min(bounds),1)
                    self.assertLessEqual(max(bounds),len(texts))
