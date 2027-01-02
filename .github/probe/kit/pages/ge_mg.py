# ge: grids without items. mg: margins that go through the upper edge of a box with a height.
import json,os,random,sys
SEED=int(os.environ.get('SEED') or 20270103); D=os.environ.get('OUT','sets')+'/'
R=random.Random(SEED)
ROOM={'abs':('','position: absolute; left: 10px; top: 5px;'),'fit':('display: block;','width: fit-content;'),'block':('display: block;',''),'col':('',''),'colS':('','align-self: flex-start;'),'row':('flex-direction: row; width: 210px;',''),'rowS':('flex-direction: row; width: 210px; align-items: flex-start;',''),'grid':('display: grid;',''),'max':('display: block; width: max-content;',''),'inline':('display: block;','display: inline-grid;')}
KIDS={'none':[],'absolute':['position: absolute; width: 30px; height: 10px; bottom: 0; right: 0;'],'gone':['display: none; width: 30px; height: 10px;'],'both':['display: none;','position: absolute; width: 30px; height: 50%;'],'one':['width: 30px; height: 10px;']}
TR=['','grid-template-rows: 40px;','grid-template-rows: 40px 30px; grid-template-columns: 50px 20px;','grid-template-columns: 50px 1fr;','grid-auto-rows: 33px;','grid-auto-rows: 33px; grid-auto-columns: 44px;','grid-template-rows: 1fr 2fr;','grid-template-rows: auto 25px; gap: 7px;','grid-template-rows: 20% 30px;','grid-template-areas: "a b" "c d"; gap: 5px 9px;','grid-template-rows: repeat(2, minmax(15px, 1fr)); row-gap: 3px;','grid-template-columns: repeat(auto-fill, 30px); grid-template-rows: 12px;','grid-template-columns: repeat(auto-fit, 30px); grid-template-rows: 12px; gap: 3px;']
SZ=['','min-height: 90px;','max-height: 50px;','aspect-ratio: 2;','aspect-ratio: 2; width: 80px;','min-height: 10px; min-width: 120px;','height: 70px;','padding: 3px 5px; border: 1px solid;','max-width: 40px;','overflow: hidden;']
out=[]
for r,(o,w) in ROOM.items():
    for disp in ('display: grid;','display: flex;','display: block;'):
        for t in (TR if 'grid' in disp else TR[1:3]):
            if r=='inline' and 'grid' not in disp: continue
            for z in SZ:
                for n in (KIDS if 'grid' in disp else ['none','absolute']):
                    if R.random()>(.5 if 'grid' in disp else .5): continue
                    own=disp+' '+w+' '+t+' '+z
                    out.append({'id':f'{r}|{disp[9:-1]}|{t}|{z}|{n}','css':'body { margin: 0 }','kids':[[-1,o,{}],[0,own,{}],[0,'height: 9px; width: 9px;',{}]]+[[1,k,{}] for k in KIDS[n]],'dpr':R.choice([1,1,2,2.625]),'steps':[]})
json.dump(out,open(D+'ge.json','w')); print(len(out))
mg=[]; C=R.choice
def box(d,own):
    s='display: '+('block' if R.random()<.85 else C(['flex','grid']))+'; '
    if own: s+=f'height: {C(["50px","20px","0","80%","60px"])}; '
    elif R.random()<.15: s+=f'min-height: {C([10,40])}px; '
    if R.random()<.75: s+=f'margin-top: {C([20,30,7,-8,-30,13])}px; '
    if R.random()<.4: s+=f'margin-bottom: {C([20,-9,11])}px; '
    if R.random()<.12: s+='padding-top: 1px; '
    if R.random()<.08: s+='border-top: 2px solid; '
    if R.random()<.1: s+=f'overflow: {C(["hidden","clip","auto"])}; '
    return s
OUT=['position: absolute; top: 5px; width: 100px; display: block;','position: fixed; top: 5px; display: block;','display: block;','display: block; flex-shrink: 0;','position: absolute; bottom: 10px; width: 50px; display: block; padding-bottom: 6px;','display: block; align-self: flex-end;']
PAR=['','display: grid;','flex-direction: row; align-items: flex-start;','display: block;','display: grid; grid-template-columns: 1fr 1fr; align-items: end;','position: absolute; display: flex; flex-direction: row;']
for i in range(4000):
    kids=[[-1,C(PAR),{}],[0,C(OUT)+(' padding-top: 1px;' if R.random()<.1 else ''),{}]]; p=1
    for d in range(R.randrange(1,4)):
        for _ in range(C([1,1,2])): kids.append([p,box(d,R.random()<.6),{}])
        p=len(kids)-1
    kids.append([p,'height: 10px; width: 20px;'+(f' margin-top: {C([20,30,-8,5])}px;' if R.random()<.7 else ''),{}]); kids.append([0,'height: 9px; width: 9px;',{}])
    mg.append({'id':f'm{i}','css':'body { margin: 0 }','kids':kids,'dpr':C([1,1,2,2.625]),'steps':[]})
json.dump(mg,open(D+'mg.json','w')); print(len(mg))
