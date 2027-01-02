# charts: the chart box of shadcn with the classes that an app adds. Every combination, so no seed.
import json,os
D=os.environ.get('OUT','sets')+'/'
CH='display: flex; flex-direction: row; justify-content: center; '
V='aspect-ratio: 16 / 9; '
CLS={'min200':V+'min-height: 200px; width: 100%','min300':V+'min-height: 300px; width: 100%','max250':V+'max-height: 250px; width: 100%','h250':'aspect-ratio: auto; height: 250px; width: 100%'}
XCLS={'min200-no-width':V+'min-height: 200px','square-max250':'aspect-ratio: 1 / 1; margin: 0 auto; max-height: 250px','square-max250-full':'aspect-ratio: 1 / 1; margin: 0 auto; width: 100%; max-height: 250px','min200-max300':V+'min-height: 200px; max-height: 300px; width: 100%','maxw300-min200':V+'min-height: 200px; max-width: 300px; width: 100%'}
# What lies in the chart: nothing, the two boxes of ResponsiveContainer, a picture of a fixed size, a box that fills the row.
IN={'empty':[],'responsive':[(0,'width: 100%; height: 100%; min-width: 0'),(1,'width: 0; height: 0; overflow: visible'),(2,'width: 320px; height: 200px; flex-shrink: 0')],'picture':[(0,'width: 320px; height: 200px; flex-shrink: 0')],'fill':[(0,'flex: 1; height: 100%')]}
CARD='display: flex; flex-direction: column; gap: 16px; padding: 16px 0; '
CLIP=CARD+'overflow: hidden; '
G2='display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; '
T='height: 20px; flex-shrink: 0'
PLACES='card card-direct card-direct-open card-plain grid grid-card grid-start block'.split()
WRAP={'page':None,'scroll':'height: 160px; overflow-y: auto; flex-shrink: 0'}
XWRAP={'placed':'position: absolute; left: 0; top: 0; width: 100%','placed-grid':'display: grid; position: absolute; left: 0; top: 0; width: 100%','placed-auto':'position: absolute; left: 0; top: 0','fixed-grid-auto':'display: grid; position: fixed; left: 0; top: 0'}
def page(pl,cl,inn,more,wrap):
    K=[]
    def add(p,s,o=None): K.append([p,s,o or {}]); return len(K)-1
    def chart(p):
        b=add(p,CH+cl); ids=[b]
        for q,s in IN[inn]: ids.append(add(ids[q],s))
    def text(p,n=1):
        for _ in range(n): add(p,T)
    top=-1
    if wrap: top=add(-1,wrap,{'scroll':'overflow-y' in wrap})
    top=add(top,'display: flex; flex-direction: column; gap: 16px; padding: 16px'+('; flex-shrink: 0' if wrap else ''))
    if pl!='block': text(top)
    if pl.startswith('card'):
        c=add(top,{'card':CLIP,'card-direct':CLIP,'card-direct-open':CARD,'card-plain':'display: flex; flex-direction: column; '}[pl])
        if pl!='card-plain': h=add(c,'display: grid; grid-auto-rows: min-content; align-items: start; gap: 4px; padding: 0 16px'); text(h,2)
        p=add(c,'padding: 0 16px') if pl=='card' else c
        chart(p)
        if more: text(p,2); text(c,1)
    elif pl.startswith('grid'):
        g=add(top,G2+('align-items: start' if pl=='grid-start' else ''))
        for n in range(3):
            if pl=='grid-card': c=add(g,CLIP); p=add(c,'padding: 0 16px')
            else: p=g
            if n==1: add(p,'height: 120px; flex-shrink: 0')
            else: chart(p)
        if more: text(g,2)
    else:
        b=add(top,'display: block'); add(b,'display: block; height: 20px'); chart(b)
        if more: add(b,'display: block; height: 20px'); add(b,'display: block; height: 20px')
    if more: text(top,3)
    return K
out=[]
def put(kind,C,W):
    for cn,cl in C.items():
        for wn,w in W.items():
            for pl in PLACES:
                for inn in IN:
                    for more in(0,1):
                        for vw in(320,390,768,1280): out.append({'id':f'{kind}/{cn}/{wn}/{pl}/{inn}/{"more" if more else "last"}/{vw}','css':'body { margin: 0 }','kids':page(pl,cl,inn,more,w),'w':vw,'h':160})
put('asked',CLS,WRAP); put('classes',XCLS,WRAP); put('placed',{**CLS,**XCLS},XWRAP)
json.dump(out,open(D+'charts.json','w')); import collections; print(collections.Counter(p['id'].split('/')[0] for p in out))
