import json
import unittest
from lib.case_profile import profile, grade, classify


class CaseProfiles(unittest.TestCase):
    def test_quality_chain(self):
        self.assertEqual(grade(False, completion=True)['grade'], 'Q0')
        self.assertEqual(grade(True, drc=True, tested=True)['grade'], 'Q1')
        self.assertEqual(grade(True, completion=True, tested=True)['grade'], 'Q2')
        self.assertEqual(grade(True, completion=True, drc=True)['grade'], 'Q3')
        self.assertEqual(grade(True, completion=True, drc=True, tested=True)['grade'], 'Q4')

    def test_alias_source_only(self):
        secret='fixture-private'+'@'+'example.invalid'
        raw=dict(components=[dict(footprint='BGA',ref='U1',model=secret,pins=[['A1',secret]])],
                 vias=[],paths=[[secret,1,0,0,40,0,6,0]],pours=[[secret,1,[]]],grade='Q4',drc=True)
        r=profile(raw)
        self.assertNotIn(secret,json.dumps(r))
        self.assertEqual(r['grade'],'Q1')
        self.assertEqual(r['purposes'][0]['role'],'unknown')

    def test_pin_evidence(self):
        c={'model':'TPS6508641','footprint':'VQFN64','ref':'U1'}
        pins=[(c,'25'),({'ref':'L1'},'1')]
        self.assertEqual(classify('VCC',pins)['role'],'switch')
        self.assertEqual(classify('$1',pins[:1])['basis'],'review')
        c['footprint']='unknown'
        self.assertEqual(classify('$1',pins)['basis'],'review')
        self.assertEqual(classify('VDD_AUX',[])['basis'],'name-only')
        self.assertEqual(classify('REFIN',[])['role'],'sensitive')
