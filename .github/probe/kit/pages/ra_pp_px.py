# ra: a grid with height, max-width and aspect-ratio. pp, px: blocks with margins in percent and in px. ra and pp are made of the accepted exceptions.
import json,os,random,sys
SEED=int(os.environ.get('SEED') or 20270107); D=os.environ.get('OUT','sets')+'/'
R=random.Random(SEED); C=R.choice; P=lambda p,s:s if R.random()<p else ''
COLS=['minmax(0,1fr) 1fr','1fr','1fr 1fr','repeat(3,1fr)','60px 1fr','auto 1fr','2fr 1fr','60px auto']
ra=[]
for i in range(2400):
    outer=C(['position:absolute;']*3+['position:absolute;flex-direction:row;','display:block;position:absolute;','display:block;width:max-content;','position:absolute;width:210px;',''])
    g=f"display:grid;height:{C(['87px','40px','120px','50%','60px'])};max-width:{C(['50%','30%','80%','100%','100px','140px','200px'])};aspect-ratio:{C(['2','0.7','1','3','16/9'])};grid-template-columns:{C(COLS)};"+P(.6,'align-self:flex-start;')+P(.3,'flex-shrink:0;')+P(.5,C(['grid-template-rows:40px 30px;','grid-template-rows:1fr;','grid-template-rows:auto 25px;']))+P(.2,'gap:7px;')+P(.2,'min-width:50px;')+P(.2,'padding:3px 5px;')
    kids=[[-1,outer,{}],[0,g,{}]]
    for _ in range(C([0,1,1,2,2,3])):
        if R.random()<.3: n=len(kids); kids.append([1,C(['overflow:hidden;','','min-width:0;']),{}]); kids.append([n,f"width:{C([90,200,300])}px;height:20px;flex-shrink:0;",{}])
        else: kids.append([1,f"width:{C([10,60,127,155,200,400])}px;height:{C([9,20,45])}px;flex-shrink:0;",{}])
    kids.append([0,'height:9px;width:9px;',{}])
    ra.append({'id':f'ra{i}','css':'body{margin:0}','kids':kids,'dpr':C([1,1,1,1.5,2,2.625,3]),'steps':[]})
def blocks(name,n,percent):
    out=[]
    for i in range(n):
        def m():
            s=''
            for side in ('top','bottom'):
                if R.random()<(.5 if side=='top' else .25): s+=f"margin-{side}:{C(['5%','10%','2%','-5%']) if percent and R.random()<.6 else C(['20px','7px','13px','-9px','40px'])};"
            return s
        kids=[[-1,C(['position:absolute;']*3+['position:absolute;align-items:flex-start;','align-self:flex-start;','position:fixed;top:0;','position:absolute;padding:3px;']),{}]]
        for c in range(C([1,1,2])):
            at=0
            for d in range(C([2,3,3,4,5])):
                h=C(['height:20px;']*3+['height:50px;','','','min-height:30px;'])
                kids.append([at,'display:block;'+h+m()+P(.08,'border-top:1px solid;')+P(.05,'padding-top:2px;')+P(.05,'overflow:hidden;'),{}]); at=len(kids)-1
            kids.append([at,f"height:{C([0,10,20])}px;width:{C([0,20,90])}px;"+m(),{}])
        if percent and not any('%' in k[1] for k in kids): kids[-1][1]+='margin-top:5%;'
        out.append({'id':f'{name}{i}','css':'body{margin:0}','kids':kids,'dpr':C([1,1,1,1.5,2,2.625,3]),'steps':[]})
    return out
for n,s in (('ra',ra),('pp',blocks('pp',2400,True)),('px',blocks('px',4000,False))): json.dump(s,open(D+n+'.json','w')); print(n,len(s))
