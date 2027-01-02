# charts-edges: what the first review of #1755 found and the other sets did not have. Grids without children and how far they scroll,
# A seed of its own (SEED) has more shapes; the set of 55003 stays as it was measured.
# `fr` columns with a minimum, and blocks with a ratio or a height around margins, alone and in each other.
import json,os,random
SEED=int(os.environ.get('SEED') or 55003); MORE=SEED!=55003; D=os.environ.get('OUT','sets')+'/'
R=random.Random(SEED); C=R.choice; P=lambda p,s:s if R.random()<p else ''; out=[]
LEN=['20px','40px','66px','100px','150px','200px','333px']; PC=['10%','25%','50%','100%']
def track(flex=True): return C(['auto','1fr','2fr','0.5fr','30px','90px','200px','25%','min-content','minmax(0, 1fr)','minmax(10%, 1fr)','minmax(50%, 1fr)','minmax(20px, 1fr)','minmax(10%, 40px)','minmax(calc(10% + 5px), 1fr)','minmax(auto, 1fr)','minmax(10%, auto)','minmax(10%, max-content)','fit-content(60px)','fit-content(20%)'] if flex else ['30px','90px','120px','200px','25%','auto','1fr','minmax(10%, 1fr)'])
def tracks(flex=True): return C([' '.join(track(flex) for _ in range(C([1,2,2,3,4]))),' '.join(track(flex) for _ in range(C([1,2,2,3]))),f'repeat({C([2,3,5])}, {track(flex)})',f'repeat({C(["auto-fill","auto-fit"])}, {C(["40px","90px"])})'])
def room(p=.35):
    s=P(p,f'width: {C(LEN+PC+["0","max-content","max-content","min-content"])}; ')+P(p,f'height: {C(LEN[:5]+PC+["0"])}; ')
    return s+P(.12,f'max-width: {C(LEN+PC)}; ')+P(.12,f'min-width: {C(LEN+PC)}; ')+P(.12,f'max-height: {C(["0","33px","80px","50%"])}; ')+P(.12,f'min-height: {C(["0","5px","60px","50%"])}; ')
OVER=['']*5+['overflow: auto; ','overflow: hidden; ','overflow: clip; ']
def edge(): return P(.15,f'padding: {C(["5px","3px 9px","10%"])}; ')+P(.1,'border: 2px solid; ')
def margin(): return P(.5,C(['margin-bottom: 18px; ','margin-top: 18px; ','margin: 7px 0 18px; ','margin: -7px 0 18px; ','margin: 9px; ','margin-bottom: 10%; ']))
PLACE=['']*3+['position: absolute; ']*2+['position: absolute; left: 20px; top: 10px; ','align-self: flex-start; ','flex-shrink: 0; ','flex: 1; ','position: relative; ']
WRAP=['','','display: block; ','display: block; position: absolute; ','position: absolute; ','width: 0; position: absolute; ','flex-direction: row; ','width: 100px; height: 50px; overflow: auto; ','height: 130px; ','display: grid; ','display: block; overflow: hidden; ','align-items: flex-start; ']
RATIO=['']*3+['aspect-ratio: 3; ']*3+['aspect-ratio: 0.5; ','aspect-ratio: 16 / 9; ']
for n in range(9000):
    K=[]
    def add(p,s): K.append([p,s,{'scroll':True} if 'overflow: auto' in s or 'overflow: hidden' in s else {}]); return len(K)-1
    def grid(p,empty):
        g='display: grid; '+P(.9,f'grid-template-columns: {tracks(not empty)}; ')+P(.75 if empty else .3,f'grid-template-rows: {C(["30% 15px","50%","minmax(10%, 20px) 8px"]) if MORE and R.random()<.3 else tracks(False)}; ')+P(.25,f'gap: {C(["6px","3px 11px"])}; ')+P(.15,f'justify-content: {C(["start","center","end","space-between"])}; ')+P(.1,f'align-content: {C(["start","center","end"])}; ')+P(.06,'direction: rtl; ')+P(.15,C(RATIO))
        i=add(p,g+room()+C(OVER)+C(PLACE)+edge()+margin()*C([0,0,1]))
        if not empty:
            if R.random()<.25:
                j=add(i,'flex-direction: row; flex-wrap: wrap')
                for _ in range(C([2,3])): add(j,f'width: {C(["30px","55px","90px"])}; height: 12px')
            for _ in range(C([1,1,2,3])): add(i,C([f'width: {C(["14px","66px","100px","333px","50%"])}; height: 8px','height: 20px','min-width: 40px; height: 8px',f'width: 50px; height: 8px; grid-column: span 2']+([C(['min-width: 0; ','width: 0; ','','max-width: 9px; '])+C(OVER[4:])+C(['padding: 5px; ','border: 2px solid; ','padding: 0 10%; '])] if MORE else [])))
        return i
    def block(p,depth):
        i=add(p,C(['display: block; ']*4+[''])+C(RATIO)+room(.2)+C(OVER if R.random()<.3 else [''])+P(.15,edge())+(P(.25,C(['overflow: clip; ','overflow: clip visible; ','max-height: 15px; ','max-height: 4px; '])) if MORE else '')+margin())
        for _ in range(C([1,1,2])): block(i,depth-1) if depth and R.random()<.6 else grid(i,True) if R.random()<.15 else add(i,C(['','display: block; '])+P(.5,'height: 6px; ')+P(.2,'aspect-ratio: 3; ')+margin())
        return i
    w=add(-1,C(WRAP)); k=n%3
    for _ in range(C([1,1,2])): grid(w,True) if k==0 else grid(w,False) if k==1 else block(w,C([0,1,2]))
    if R.random()<.6: add(C([-1,w]),'width: 9px; height: 9px')
    out.append({'id':f'd{n}','css':'body { margin: 0 }','kids':K,'w':320 if n%2 else 390,'h':160})
out.append({'id':'d9000','css':'body { margin: 0 }','kids':[[-1,'width: 66px; height: 20px; overflow: auto; direction: rtl',{'scroll':True}],[0,'width: 100px; height: 8px; flex-shrink: 0',{}]],'w':390,'h':160})
json.dump(out,open(D+(f'charts-edges-{SEED}.json' if MORE else 'charts-edges.json'),'w'))
