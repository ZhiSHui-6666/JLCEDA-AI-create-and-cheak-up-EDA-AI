from pathlib import Path
import sys,unittest,hashlib
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'lib'))
import pcb_assembly as assembly

def component(name,x):
    return dict(id=name,X=x/.0254,Y=0,Footprint={'uuid':'fp'},Rotation=0,ManufacturerId='chip')

class AssemblyTest(unittest.TestCase):
    def setUp(self):
        self.obj=['usemtl body','v 0 -1 0','v 2 1 1','usemtl base','v -3 -3 -1','v 10 10 0']
        self.parts={'U1':component('A',1),'U2':component('B',6)}

    def test_isolate_missing_model(self):
        diag=[]
        models,group=assembly.model_groups(self.obj,self.parts,diagnosis=diag)
        self.assertEqual(set(models),{'U1'})
        self.assertEqual(diag[0]['ref'],'U2')
        self.assertEqual(diag[0]['code'],'MODEL_UNCOVERED')
        self.assertEqual(group,{0:'U1'})

    def test_offset_is_bound_to_actual_export_and_part(self):
        c={'Q1':component('Q',0)}
        origin=dict(source='synthetic',offsetMm=[1,0],manufacturerId='chip',footprintUuid='fp',
                    modelDigest=hashlib.sha256('\n'.join(self.obj).encode()).hexdigest())
        with self.assertRaises(ValueError):assembly.model_groups(self.obj,c)
        self.assertIn('Q1',assembly.model_groups(self.obj,c,{'Q1':origin})[0])
        for k in ['modelDigest','manufacturerId','footprintUuid']:
            with self.assertRaises(ValueError):assembly.model_groups(self.obj,c,{'Q1':{**origin,k:'different'}})

    def test_solder_macro_and_invalid_contour(self):
        lines=['%AMPolygonMacro1*4,1,3,0,0,1,0,1,1,0,0,0*%','%ADD20PolygonMacro1*%','G54D20*','G01X100000Y0D03*']
        regions=[]
        self.assertEqual(assembly.flashes(lines,regions),[])
        self.assertEqual(regions[0][0],(1,0))
        with self.assertRaises(ValueError):assembly.flashes([lines[0].replace('1,3,','1,4,'),*lines[1:]],[])
