# gz: a grid with any size, limit, ratio and place, in any parent.
import json,os,random,sys
SEED=int(os.environ.get('SEED') or 907); D=os.environ.get('OUT','sets')+'/'
R=random.Random(SEED); out=[]
outer=['','display:block;','display:block;width:max-content;','display:block;width:fit-content;','flex-direction:row;','height:120px;','height:120px;flex-direction:row;','display:grid;','display:grid;grid-template-columns:auto 1fr;position:absolute;','position:absolute;','position:absolute;height:130px;','display:block;position:absolute;width:150px;','width:190px;align-items:flex-start;']
cols=['','1fr','1fr 1fr','auto 1fr','minmax(0,1fr)','minmax(0,1fr) 1fr','60px 1fr','0.3fr 0.4fr','25% 40px','25% 1fr','30% auto','auto auto','minmax(40px,90px) 1fr','fit-content(90px) 1fr','repeat(3,40px)','repeat(auto-fill,50px)','repeat(auto-fit,minmax(50px,1fr))']
rows=['','40px','40px 30px','1fr 2fr','20% 30px','auto 25px','50% 50%']
size=['','','','height:87px;','height:51px;','width:130px;','width:80px;','width:50%;','height:50%;']
lim=['','','max-height:50%;','max-height:25%;','max-height:30px;','min-height:50%;','min-height:100%;','min-height:35px;','max-width:50%;','max-width:200px;','max-width:70px;','min-width:300px;','min-width:50px;','min-width:60%;','max-height:50%;min-height:20px;','max-width:200px;max-height:40px;']
ratio=['','','','aspect-ratio:2;','aspect-ratio:0.7;']
ext=['','','padding:3px 5px;','border:2px solid;','padding:5px;box-sizing:content-box;','overflow:hidden;','overflow:clip;']
place=['','','position:absolute;','position:fixed;top:0;','align-self:flex-start;','flex-shrink:0;','flex:1;']
gap=['','gap:7px;','gap:1px 11px;']
kid=[[],[],[],['position:absolute;width:99px;height:99px;'],['display:none;width:99px;height:99px;'],['width:400px;height:20px;'],['width:127px;height:20px;'],['width:155px;height:20px;','width:30px;height:12px;'],['overflow:hidden;','>width:400px;height:20px;'],['min-width:300px;','>width:400px;height:20px;'],['min-width:0;','>width:400px;height:20px;'],['max-width:90px;','>width:400px;height:20px;'],['min-width:120px;','>width:200px;height:20px;'],['height:50%;width:30px;'],['width:50%;height:20px;'],['aspect-ratio:3;height:20px;'],['overflow:hidden;','>width:200px;height:20px;','width:60px;height:9px;']]
for n in range(9000):
    o=R.choice(outer); g='display:grid;'+''.join(R.choice(x) for x in(size,lim,ratio,ext,place,gap)); c=R.choice(cols); r=R.choice(rows)
    if c: g+=f'grid-template-columns:{c};'
    if r: g+=f'grid-template-rows:{r};'
    k=[[-1,o,{}],[0,g,{}]]; last=1
    for s in R.choice(kid):
        if s[0]=='>': k.append([last,s[1:]+'flex-shrink:0;',{}])
        else: k.append([1,s+'flex-shrink:0;',{}]); last=len(k)-1
    k.append([0,'height:9px;width:9px;',{}]); out.append({'id':f'z{n}','css':'body{margin:0}','kids':k,'dpr':R.choice([1,1,1.5,2,2.625,3]),'steps':[]})
json.dump(out,open(D+'gz.json','w'))
