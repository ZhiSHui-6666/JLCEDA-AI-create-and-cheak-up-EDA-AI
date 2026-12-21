import io
import unittest
import zipfile
from lib.pcb_copper import audit


def rectangle(a, b, c, d):
    def coord(x, y, code):
        return f'G01X{x*100000}Y{y*100000}D0{code}*'
    return '\n'.join(['G36*', coord(a,b,2), coord(c,b,1), coord(c,d,1),
                      coord(a,d,1), coord(a,b,1), 'G37*'])


def measure(data, ext='.G1', prefix='%MOMM*%'):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w') as z:
        z.writestr('example.G1', f'{prefix}\n%FSLAX45Y45*%\n{data}\nM02*\n')
    probes = [dict(X=i/.0254, Y=5/.0254, id=str(i)) for i in (2,5,8)]
    return audit(buf.getvalue(), [dict(layer=15, ext=ext, probes=probes)])[15]


class TestCopper(unittest.TestCase):
    def test_thermal(self):
        m = measure(rectangle(0,0,10,10)+'\n%LPC*%\n'+rectangle(3,3,7,7))
        self.assertEqual(list(m['components'].values()), [84])
        self.assertEqual(m['hits']['2'], m['hits']['8'])
        self.assertNotIn('5', m['hits'])

    def test_flash_is_not_a_plane(self):
        m = measure(rectangle(0,0,4,10)+'\n%ADD10C,0.5*%\nG54D10*\nG01X800000Y500000D03*')
        self.assertIn(m['hits']['2'], m['regionComponents'])
        self.assertNotIn(m['hits']['8'], m['regionComponents'])

    def test_slot(self):
        m = measure(rectangle(0,0,10,10)+'\n%LPC*%\n'+rectangle(4,-1,6,11))
        self.assertEqual(sorted(m['components'].values()), [40,40])
        self.assertNotEqual(m['hits']['2'], m['hits']['8'])

    def test_flashes(self):
        m = measure('%ADD10C,0.5*%\nG54D10*\nG01X100000Y100000D03*')
        self.assertEqual(m['flashes'], 1)
        self.assertEqual(m['regions'], 0)
        self.assertNotIn('components', m)

    def test_missing(self):
        for r in (measure('', '.G2'), measure('', prefix='%MOIN*%'),
                  measure('G36*\nG01X0Y0D02*\nG37*'), measure(rectangle(0,0,3,3)+'\n%IPNEG*%')):
            self.assertIn('missing', r)
