# gw: one grid whose width comes from its content: every room, track list and kind of children.
import json,os,random,sys
SEED=int(os.environ.get('SEED') or 20270102); D=os.environ.get('OUT','sets')+'/'
R=random.Random(SEED)
ROOM={'abs':('','position: absolute; left: 10px; top: 5px;'),'absR':('','position: absolute; right: 20px; top: 5px;'),'absLR':('','position: absolute; left: 15px; right: 20px; top: 5px;'),
'fixed':('','position: fixed; left: 7px; top: 5px;'),
'fit':('display: block;','width: fit-content;'),'max':('display: block;','width: max-content;'),'min':('display: block;','width: min-content;'),
'row':('flex-direction: row; width: 210px;',''),'rowS':('flex-direction: row; width: 210px;','flex-shrink: 0;'),'col':('','align-self: flex-start;'),
'inline':('display: block;','display: inline-grid;'),'inAbs':('position: absolute; left: 3px;',''),'inMax':('display: block; width: max-content;',''),
'inGrid':('display: grid; position: absolute; grid-template-columns: auto 1fr;',''),'item':('display: grid; grid-template-columns: 90px 1fr;','justify-self: start;'),
'inFixedW':('width: 130px; display: block;','position: absolute;')}
COLS=['60px','60px auto','repeat(3,40px)','repeat(3,1fr)','1fr 1fr','1fr','2fr 1fr','0.5fr','auto auto','minmax(50px,1fr) 1fr','minmax(0,1fr) 1fr','minmax(40px,90px) 1fr','minmax(auto,80px)','20% 1fr','30% auto','25% 40px','fit-content(90px) 1fr','repeat(auto-fill,50px)','repeat(auto-fit,minmax(50px,1fr))','none','40px 1fr auto']
W='width: %dpx; height: 20px; flex-shrink: 0;'
WRAP=('flex-direction: row; flex-wrap: wrap;',[W%50]*3)
KIDS={'none':[],'absolute only':['position: absolute; width: 30px; height: 10px;'],'empty text':['T'],'empty box':[''],'127':[W%127],'10 and 127':[W%10,W%127],'400':[W%400],'wraps':[WRAP],'four':[W%30,WRAP,W%70,W%15],'spans':[W%150+' grid-column: span 2;']}
out=[]
for r,(outer,own) in ROOM.items():
    for c in COLS:
        for n,ks in KIDS.items():
            for v in range(2):
                m=[]
                if v:
                    if R.random()<.5: m.append(f'gap: {R.choice([1,4,11])}px;')
                    if R.random()<.4: m.append(f'padding: {R.randrange(6)}px {R.randrange(9)}px;')
                    if R.random()<.25: m.append('border: 2px solid;')
                    if R.random()<.25: m.append(f'min-width: {R.choice([50,150,300])}px;')
                    if R.random()<.25: m.append(f'max-width: {R.choice([40,120,200])}px;')
                    if R.random()<.3: m.append(f'grid-template-rows: {R.choice(["40px","30px 1fr","1fr 2fr","auto 20px"])};')
                    if R.random()<.2: m.append('direction: rtl;')
                    if R.random()<.2: m.append(f'justify-content: {R.choice(["center","end","space-between"])};')
                    if R.random()<.15: m.append('grid-auto-columns: 35px;')
                if R.random()<.5: m.append(f'height: {R.choice([60,229])}px;')
                kids=[[-1,outer,{}],[0,'display: grid; '+own+' grid-template-columns: '+c+'; '+' '.join(m),{}]]
                if r=='item': kids.append([0,W%20,{}])
                for k in ks:
                    i=len(kids)
                    if k=='T': kids.append([1,'',{'text':''}])
                    elif isinstance(k,tuple): kids.append([1,k[0],{}]); kids+=[[i,q,{}] for q in k[1]]
                    else: kids.append([1,k,{}])
                out.append({'id':f'{r}|{c}|{n}|{v}','css':'body { margin: 0 }','kids':kids,'dpr':R.choice([1,1,1,2,3,1.5,2.625]) if v else 1,'steps':[]})
json.dump(out,open(D+'gw.json','w')); print(len(out))
