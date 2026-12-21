import json
import unittest

from tools.export_public_library import pcb, schematic, signal, Names


class PublicLibraryTest(unittest.TestCase):
    def test_geometry_and_consistent_aliases(self):
        secret = 'fixture-contact' + '@' + 'example.invalid'
        comp = dict(ref='U10',model='RK3066 '+secret,footprint='BGA400 '+secret,
                    layer=1,x=20,y=-5,angle=90,value=secret,locked=False,pins=[['A1',secret]])
        raw = dict(title=secret,components=[comp],nets=[secret],unmatchedPadNets=0,layers={'1':secret},
                   paths=[[secret,1,2,3,4,5,6,0]],vias=[[secret,4,5,6,7]],freePads=[],
                   pours=[[secret,1,[secret]]],outlines=[],author=secret)
        result=pcb(raw,'测试模块')
        self.assertNotIn(secret,json.dumps(result))
        self.assertEqual('RK3066',result['components'][0]['model'])
        self.assertEqual(result['nets'][0],result['components'][0]['pins'][0][1])
        self.assertEqual(result['paths'][0][0],result['vias'][0][0])
        self.assertEqual(result['paths'][0][1:],raw['paths'][0][1:])

    def test_annotations_and_identity(self):
        secret='not-for-release'
        part=dict(ref='U2',key='U2#2',symbol=secret,model=secret,value=secret,pos=[10,20],
                  angle=0,mirror=False,labels=[dict(field='Name',text=secret,offset=[1,2],angle=0)])
        raw=dict(doc=secret,yTransform=1,notes=[dict(text=secret)],parts=[part],
                 flags=[],wires=[dict(net=secret,segments=[[1,2,3,4]])],frames=[],labels=[])
        page=schematic(raw,'sheet-1')
        self.assertNotIn(secret,json.dumps(page))
        self.assertEqual('U2#2',page['parts'][0]['key'])
        self.assertEqual(page['wires'][0]['segments'],raw['wires'][0]['segments'])

    def test_known_signals_only(self):
        for n in ('DRAM_SDQS0_B','DDR3_DQ3','D0_LDQSP','VDD_LOGIC','GND'):
            self.assertTrue(signal(n),n)
        for n in ('user'+'@'+'example.invalid','board_alias','私人备注','D:/folder','138'+'0'*8):
            self.assertFalse(signal(n))
        names=Names()
        self.assertNotEqual(names.get('NET','custom-a'),names.get('NET','custom-b'))
        self.assertEqual(names.get('REF','R12'),'R12')
