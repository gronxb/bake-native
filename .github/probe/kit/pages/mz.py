# mz: nested blocks with margins.
import json,os,random,sys
SEED=int(os.environ.get('SEED') or 20270102); D=os.environ.get('OUT','sets')+'/'
R=random.Random(SEED); out=[]
M=['','','','margin-top:13px;','margin-top:-8px;','margin-bottom:11px;','margin:7px 0;','margin-top:20px;margin-bottom:-9px;','margin-top:5%;']
H=['','','height:50px;','height:20px;','height:0;','min-height:40px;','height:60%;','max-height:15px;']
E=['','','','','padding-top:1px;','border-top:1px solid;','overflow:hidden;','padding-bottom:4px;','width:60px;']
T=['display:block;']*7+['display:flex;','display:grid;','','display:none;']
P=['','','','','','position:absolute;','position:relative;']
for n in range(6000):
    k=[[-1,R.choice(['','display:block;','display:block;position:absolute;top:3px;width:120px;','display:block;position:fixed;top:3px;','display:block;flex-shrink:0;','position:absolute;','display:flex;flex-direction:row;height:120px;']),{}]]
    for i in range(R.randint(2,8)):
        par=R.choice([len(k)-1,len(k)-1,len(k)-1,R.randrange(len(k))]); k.append([par,''.join(R.choice(x) for x in(T,M,H,E,P)),{}])
    k.append([len(k)-1,'height:10px;width:20px;'+R.choice(M),{}]); k.append([-1,'height:9px;width:9px;',{}])
    out.append({'id':f'y{n}','css':'body{margin:0}','kids':k,'dpr':R.choice([1,1,1.5,2,2.625,3]),'steps':[]})
json.dump(out,open(D+'mz.json','w'))
