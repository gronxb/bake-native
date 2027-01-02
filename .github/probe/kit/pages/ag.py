# ag: ordinary pages with absolute boxes and grids in each other.
import json,os,random,sys
SEED=int(os.environ.get('SEED') or 20270102); D=os.environ.get('OUT','sets')+'/'
R=random.Random(SEED); r=R.randint; c=R.choice; P=[]
def size(a): return f'{a}:{c([r(5,300),r(5,120)])}px;' if R.random()<.8 else f'{a}:{c([25,50,100])}%;'
def style(depth):
    s=''; d=c(['flex','flex','grid','grid','block','row'])
    if d=='grid':
        s+='display:grid;'+c(['','grid-template-columns:1fr 1fr;','grid-template-columns:60px auto;','grid-template-columns:repeat(3,1fr);'])+c(['','','grid-template-rows:auto 40px;','grid-template-rows:1fr 2fr;','grid-auto-rows:30px;','grid-auto-rows:minmax(20px,auto);'])+c(['','','align-content:center;','align-items:start;','justify-items:end;','align-content:space-between;'])
    elif d=='block': s+='display:block;'
    elif d=='row': s+='flex-direction:row;'+c(['','flex-wrap:wrap;'])
    if R.random()<.35: s+=f'gap:{r(1,12)}px;'
    if R.random()<.5:
        s+='position:absolute;'
        for a in('top','bottom','left','right'):
            if R.random()<.35: s+=f'{a}:{r(-20,80)}px;'
    elif R.random()<.4: s+='position:relative;'
    if R.random()<.45: s+=size('width')
    if R.random()<.4: s+=size('height')
    if R.random()<.2: s+=size('max-height')
    if R.random()<.15: s+=size('min-height')
    if R.random()<.15: s+=size('max-width')
    if R.random()<.2: s+=f'padding:{r(0,9)}px {r(0,9)}px;'
    if R.random()<.2: s+=f'margin:{r(-5,12)}px {r(0,12)}px;'
    if R.random()<.25: s+='overflow:hidden;'
    if R.random()<.2: s+='flex-shrink:0;'
    if R.random()<.1: s+='align-self:'+c(['center','end','start'])+';'
    return s
for i in range(6000):
    n=r(4,9); kids=[]; d=[]
    for k in range(n):
        o=-1 if not k or R.random()<.25 else r(0,k-1)
        if o>=0 and d[o]>3: o=-1
        d.append(0 if o<0 else d[o]+1); kids.append([o,style(d[-1]),{}])
    leaf=set(range(n))-{k[0] for k in kids}
    for k in leaf:
        if 'height' not in kids[k][1].replace('max-height','').replace('min-height',''): kids[k][1]+=f'height:{r(5,250)}px;'
    P.append({'id':f'ag/{i}','css':'body{margin:0}'+c(['','html,body,#root{height:100%}','#root{position:relative}']),'kids':kids,'dpr':1,'steps':[]})
json.dump(P,open(D+'ag.json','w'))
