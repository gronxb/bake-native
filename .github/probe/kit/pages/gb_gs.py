# gb: fr columns near the limit of the room. gs: grids whose children come and go.
import json,os,random,sys
SEED=int(os.environ.get('SEED') or 20270104); D=os.environ.get('OUT','sets')+'/'
R=random.Random(SEED); C=R.choice
COL=['0.5fr','0.3fr 0.4fr','0.5fr 60px','60px 0.25fr 0.25fr','40px 1fr','1fr 40px 2fr','200px 1fr','300px 1fr','150px 150px 1fr','300px 40px 0.5fr','auto 1fr','1fr 1fr 1fr','minmax(100px,1fr) 1fr','1fr auto 90px']
gb=[]
for i in range(4000):
    dpr=C([1,2,2.625,3,1.5]); col=C(COL); n=C([1,2,3]); room=C(['position: absolute; left: 0; top: 0;','width: fit-content;','align-self: flex-start;','position: absolute; right: 10px; top: 0;'])
    frs=sum(t.endswith('fr') for t in col.split()); near=R.random()<.5; kids=[]
    for j in range(n):
        w=C([30,90,127,155,250,400]) if not near else round(280/max(frs,1)+C([-1,0,1])*C([1/3,1/2.625,.5,1/64,1]),4)
        kids.append(f'width: {w}px; height: 10px; flex-shrink: 0;')
    m=(f'min-width: {C([50,200,300,350])}px; ' if R.random()<.3 else '')+(f'max-width: {C([40,120,250,279.6])}px; ' if R.random()<.3 else '')+(f'gap: {C([1,7])}px; ' if R.random()<.3 else '')+(f'padding: 0 {C([1,6.5])}px; ' if R.random()<.3 else '')
    gb.append({'id':f'{col}|{i}','css':'body { margin: 0 }','kids':[[-1,'display: block;' if 'fit' in room else '',{}],[0,f'display: grid; {room} grid-template-columns: {col}; {m}',{}]]+[[1,k,{}] for k in kids],'dpr':dpr,'steps':[]})
gs=[]
TR=['grid-template-rows: 40px 30px; grid-template-columns: 50px 20px;','grid-auto-rows: 33px; grid-auto-columns: 44px;','grid-template-columns: 60px auto; gap: 5px;','grid-template-columns: 1fr 1fr; grid-template-rows: 25px;','grid-template-columns: repeat(3,40px); padding: 3px;']
for i in range(900):
    room=C(['position: absolute; left: 10px; top: 5px;','','align-self: flex-start;']); own=f'display: grid; {room} {C(TR)}'
    ps=C(['','.s1::before { content: ""; width: 12px; height: 8px; }','.s1::after { content: ""; display: block; width: 90px; height: 50px; }','.s1::before { content: ""; position: absolute; width: 12px; height: 8px; }'])
    css='body { margin: 0 } '+ps; kid='width: 130px; height: 45px;'
    kids=[[-1,'',{}],[0,own,{}],[0,'width: 9px; height: 9px;',{}],[1,kid,{}]]+([[1,'width: 10px; height: 10px;',{}]] if R.random()<.4 else [])
    last=len(kids)-1; st=[]
    k=R.randrange(5)
    if k==0: st=[['style',3,kid+' display: none;'],['style',3,kid],['rm',3]]
    if k==1: st=[['rm',last]]+([['rm',3]] if last>3 else [])
    if k==2: st=[['rm',3],['style',1,own.replace('display: grid','display: flex')],['style',1,own]]
    if k==3: st=[['style',3,kid+' position: absolute;'],['style',3,kid],['style',1,own+' min-height: 77px;']]
    if k==4: st=[['rm',3],['css','body { margin: 0 } .s1::before { content: ""; width: 31px; height: 9px; }'],['css','body { margin: 0 }']]
    gs.append({'id':f's{i}','css':css,'kids':kids,'dpr':C([1,2,2.625]),'steps':st})
json.dump(gb,open(D+'gb.json','w')); json.dump(gs,open(D+'gs.json','w')); print(len(gb),len(gs))
