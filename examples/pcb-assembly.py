"""Two synthetic parts for the offline assembly smoke test. No editor or third-party data."""
import base64
import io
import json
import sys
from zipfile import ZipFile, ZIP_DEFLATED


def archive(files):
    stream = io.BytesIO()
    with ZipFile(stream, 'w', compression=ZIP_DEFLATED) as output:
        for name, content in files.items():
            output.writestr(name, content)
    return base64.b64encode(stream.getvalue()).decode('ascii')


def meshes(fault,misalign=False):
    out = []
    for index, (x, y, z, w, h, t) in enumerate([
        (3.15 if misalign else 2.54, 2.54, 0, 1.9 if fault else .65, .65, .9),
        (5.588, 2.54, 0, 1.5 if fault else .65, .53, .7),
        (4, 3, -1.6, 4, 3, 1.6)
    ]):
        out.append(f'usemtl part{index}')
        for level in [z, z+t]:
            for u, v in [(-w, -h), (w, -h), (w, h), (-w, h)]:
                out.append(f'v {x+u} {y+v} {level}')
        for a, b, c, d in [(1,2,3,4),(5,8,7,6),(1,5,6,2),(2,6,7,3),(3,7,8,4),(4,8,5,1)]:
            for tri in [(a,b,c),(a,c,d)]:
                out.append('f '+' '.join(str(index*8+i) for i in tri))
    return '\n'.join(out)


def sample(fault=False, self_silk=False, paste_hole=False):
    b = dict(unit='mil', sessionId='demo', server={'version':'synthetic'},
             target=dict(projectId='demo', documentId='demo-page', kind='pcb'),
             copperCount=2, rules=dict(name='Two Layers'), rats=dict(items=[], total=0, hasMore=False),
             drc=dict(state='passed',failedItems=0,totalCount=0,groups=[]),
             stack=dict(layers=[]), layerList=[], Component=[], Pad=[], Via=[],
             Polyline=[], Arc=[], Fill=[], Pour=[], Poured=[],
             Line=[dict(id='trace', StartX=100, StartY=100, EndX=220, EndY=100,
                        LineWidth=8, Layer=1, Net='OUT')])
    data = dict(attr=[],fp={},errors=[])
    flash = ''
    silk = 'G04 Text Start*\nG54D10*\n'
    outlines = ''
    for index, x in enumerate([100,220],1):
        ref = 'T'+str(index)
        pad = ref+'p'
        b['Component'].append(dict(id=ref, Designator=ref, X=x, Y=100, Layer=1, Rotation=0,
                                   Pads=[dict(primitiveId='p')], Footprint=dict(uuid=ref,libraryUuid='demo')))
        b['Pad'].append(dict(id=pad, PadNumber='1', X=x, Y=100, Layer=1, Rotation=0,
                             Net='OUT', Pad=['RECT',32,32,0]))
        b['stack']['layers'].append(dict(kind='copper',layerId=index))
        b['layerList'].append(dict(id=index,type='SIGNAL',layerStatus=1))
        b['Pour'].append(dict(id=ref,Net='GND',Layer=index))
        b['Poured'].append(dict(id=ref,Layer=index,PourPrimitiveId=ref,
                                PourFills=[dict(fill=True,path=[3,16,'L',29,16,29,21,3,21,3,16])]))
        letter_x = 220 if index==1 and fault else x
        letter_y = 100 if index==1 and fault else 150
        if self_silk and index==1:
            letter_y=70
        data['attr'].append(dict(Layer=3,ValueVisible=True,Value=ref,AlignMode=3,
                                  FontSize=40,X=letter_x,Y=letter_y,Rotation=0))
        def stroke(a, y):
            return f'G01X{a*2540}Y{y*2540}D02*\nG01X{(a+10)*2540}Y{y*2540}D01*\n'
        silk += stroke(letter_x,letter_y)
        y = 100 if index==2 and fault else 70
        outlines += stroke(x,y)
        data['fp'][ref]='{"type":"POLY","id":"s"}||'+json.dumps(dict(layerId=3,path=[0,y-100,'L',10,y-100]))+'|'
        flash += f'G01X{x*2540}Y254000D03*\n'
    prefix='%FSLAX45Y45*%\n%MOMM*%\n'
    pad_file=prefix+'%ADD10R,0.82X0.82*%\nG54D10*\n'+flash+'M02*'
    files={'test.GTS':pad_file, 'test.GTP':pad_file,
           'test.GTO':prefix+'%ADD10C,0.1*%\n'+silk+'G04 Text End*\n'+outlines+'M02*'}
    if paste_hole:
        files['test.GTP']=pad_file.replace('M02*','G01X406400Y254000D03*\nM02*')
    if fault or paste_hole:
        x=160 if paste_hole else 100
        b['Via'].append(dict(id='v1',Net='OUT',X=x,Y=100,HoleDiameter=12,Diameter=24))
        files['test_Via.DRL']=('M48\nMETRIC,LZ,0000.00000\nT01C0.30480\n%\nG90\nT01\n'
                               f'X{x*.0254:.5f}Y2.54\nM30\n')
    # The same plated return via links the two real copper strips. OUT is separate.
    b['Via'].append(dict(id='return', Net='GND', ViaType=0, X=160, Y=185, HoleDiameter=12, Diameter=24))
    drill = files.get('test_Via.DRL','M48\nMETRIC,LZ,0000.00000\nT01C0.30480\n%\nG90\nT01\nM30\n')
    files['test_Via.DRL'] = drill.replace('M30','X4.06400Y4.69900\nM30')
    strip = ('G36*\nG01X76200Y406400D02*\nG01X736600Y406400D01*\n'
             'G01X736600Y533400D01*\nG01X76200Y533400D01*\nG01X76200Y406400D01*\nG37*\n')
    trace = '%ADD11C,0.2032*%\nG54D11*\nG01X254000Y254000D02*\nG01X558800Y254000D01*\n'
    files['test.GTL'] = prefix+'%ADD10R,0.82X0.82*%\nG54D10*\n'+flash+trace+strip+'M02*'
    files['test.GBL'] = prefix+strip+'M02*'
    data['obj']=archive({'test.obj':meshes(fault,'--misalign' in sys.argv)})
    data['gerber']=archive(files)
    return dict(board=b,data=data)


if __name__=='__main__':
    print(json.dumps(sample('--faults' in sys.argv,'--self-silk' in sys.argv,'--paste-hole' in sys.argv)))
