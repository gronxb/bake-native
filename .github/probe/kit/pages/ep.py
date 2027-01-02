# ep: grids with tracks in percent and no items. Every combination, so no seed.
import itertools
import json,os
D=os.environ.get('OUT','sets')+'/'
o=[]
C=['50%','30% 20%','100%','25% 25% 25%','60% 60%','minmax(0,1fr)','minmax(0,1fr) minmax(0,1fr)','repeat(3,minmax(0,1fr))','minmax(0,50%)','minmax(20px,50%)','minmax(0,1fr) 30%','']
Rw=['','50%','30% 40%','minmax(0,1fr)','20px']
S=['','width:120px;','height:60px;','min-width:50px;','max-width:90px;','min-height:40px;','aspect-ratio:2;','padding:3px 5px;','max-height:50%;']
O=['','display:block;','display:block;width:max-content;','flex-direction:row;height:120px;','position:absolute;']
P=['','position:absolute;','gap:7px;','gap:7px;position:absolute;']
n=0
for c,r,s,q,p in itertools.product(C,Rw,S,O,P):
    n+=1
    if n%3: continue
    g='display:grid;'+(f'grid-template-columns:{c};' if c else '')+(f'grid-template-rows:{r};' if r else '')+s+p
    o.append({'id':f'e{n}','css':'body{margin:0}','dpr':[1,2,2.625][n%9//3],'steps':[],'kids':[[-1,q,{}],[0,g,{}],[0,'height:9px;width:9px;',{}]]})
json.dump(o,open(D+'ep.json','w'))
