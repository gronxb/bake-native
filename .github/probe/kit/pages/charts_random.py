# charts-random: a box with a ratio and limits, as an app builds a chart, in random cards, grids, rows and placed boxes.
import json,os,random
SEED=int(os.environ.get('SEED') or 55001); D=os.environ.get('OUT','sets')+'/'
R=random.Random(SEED); C=R.choice; P=lambda p,s:s if R.random()<p else ''; out=[]
def limits():
    s=''
    if R.random()<.6: s+=f"min-height: {C([80,150,200,240,300,350])}px; "
    if R.random()<.4: s+=f"max-height: {C([120,180,250,320])}px; "
    if R.random()<.15: s+=f"min-width: {C(['120px','200px','300px','50%'])}; "
    if R.random()<.2: s+=f"max-width: {C(['200px','300px','450px','50%','100%'])}; "
    return s
def chart():
    d=C(['display: flex; flex-direction: row; justify-content: center; ']*3+['display: flex; flex-direction: column; ','display: block; ','display: grid; '])
    r=C(['16 / 9']*3+['1 / 1','4 / 3','3 / 2','21 / 9','3 / 4'])
    w=C(['width: 100%; ']*4+['','width: 240px; ','width: 60%; ']); h=C(['']*6+['height: 200px; ','height: 50%; '])
    return d+f'aspect-ratio: {r}; '+w+h+limits()+P(.15,'margin: 0 auto; ')+P(.15,'padding: 8px; ')+P(.1,'flex: 1; ')+P(.1,'flex-shrink: 0; ')+P(.1,'overflow: hidden; ')+P(.08,'align-self: center; ')+P(.05,'box-sizing: content-box; padding: 6px; ')
INNER=[[],[],[(0,'width: 100%; height: 100%')],[(0,'width: 320px; height: 200px; flex-shrink: 0')],[(0,'width: 100%; height: 100%; min-width: 0'),(1,'width: 0; height: 0; overflow: visible'),(2,'width: 320px; height: 200px; flex-shrink: 0')],[(0,'flex: 1; height: 100%')],[(0,'width: 90px; height: 40px')]]
GAP=['','gap: 8px; ','gap: 16px; ']
def box():
    return C(['display: flex; flex-direction: column; padding: 16px 0; overflow: hidden; ','display: flex; flex-direction: column; ','display: block; padding: 0 16px; ','display: flex; flex-direction: row; ','display: flex; flex-direction: row; align-items: flex-start; ','display: flex; flex-direction: row; flex-wrap: wrap; ','display: grid; ','display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); ','display: grid; grid-template-columns: 1fr 1fr; align-items: start; ','display: grid; grid-template-columns: 2fr 1fr; ','display: grid; grid-template-columns: auto 1fr; '])+C(GAP)+P(.1,'flex: 1; ')+P(.05,'height: 260px; ')+P(.05,'max-width: 420px; ')
OUT=['']*4+['height: 160px; overflow-y: auto; flex-shrink: 0']+['position: absolute; left: 0; top: 0; width: 100%','position: absolute; left: 0; top: 0','display: grid; position: absolute; left: 0; top: 0','position: fixed; left: 0; top: 0; right: 0']
for n in range(8000):
    K=[]
    def add(p,s,o=None): K.append([p,s,o or {}]); return len(K)-1
    o=C(OUT); t=add(-1,o,{'scroll':'overflow-y' in o}) if o else -1; p=add(t,C(['display: flex; flex-direction: column; padding: 16px; ','display: block; padding: 16px; ','display: flex; flex-direction: column; '])+C(GAP))
    for _ in range(C([0,1,1,2])): p=add(p,box())
    for k in range(C([1,1,2,3])):
        if k and R.random()<.5: add(p,C(['width: 100px; height: 60px','height: 120px','flex: 1; height: 30px'])); continue
        ids=[add(p,chart())]
        for q,s in C(INNER): ids.append(add(ids[q],s))
    if R.random()<.5: add(p,'height: 20px; flex-shrink: 0')
    if R.random()<.5: add(C([t,p]),'height: 30px; flex-shrink: 0')
    out.append({'id':f'r{n}','css':'body { margin: 0 }','kids':K,'w':C([320,390,768,1280]),'h':160})
json.dump(out,open(D+'charts-random.json','w'))
