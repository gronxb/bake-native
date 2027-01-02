# common2.py: the ordinary shapes that the coordinator named, in windows of 360, 390 and 768, and from right to left
import json,itertools,collections
out=[]
T='font-size:10px;line-height:14px;display:block;'; L='mm mmm mm mmmm mm mmm mm mmmm mm mmm mm mmmm mm mm mmm mmmm mm mmm mm mmmm mm mmm mm mmmm mm mmm mm mm mmmm mmm mm mmm'
def add(name,kids,W=(360,390,768),D=('ltr','rtl')):
    for w in W:
        for d in D:
            if d=='rtl' and w!=390: continue
            out.append({'id':f'{name}/{w}/{d}','css':'body { margin: 0'+('; direction: rtl' if d=='rtl' else '')+' }','kids':kids,'w':w,'h':160})
def put(kids,at,c):
    if c=='text': kids.append([at,T,{'text':L*(3 if 1 else 1)}])
    if c=='img': kids.append([at,'width:900px;aspect-ratio:16/9;',{}])
    if c=='img100': kids.append([at,'width:100%;aspect-ratio:16/9;',{}])
    if c=='table':
        i=len(kids); kids.append([at,'flex-direction:row;',{}]); kids+= [[i,'width:160px;height:12px;flex-shrink:0;',{}] for _ in range(6)]
    if c=='scroll':
        i=len(kids); kids.append([at,'overflow:auto;',{'scroll':True}]); kids.append([i,'width:900px;height:12px;',{}])
    if c=='word': kids.append([at,T,{'text':'mmmmmm'}])
par={'block':'display:block;','col':'','row':'flex-direction:row;','card':'padding:16px;gap:8px;','card-row':'flex-direction:row;padding:16px;gap:12px;','sheet':'position:absolute;left:0;right:0;','menu':'position:absolute;','menu-row':'position:absolute;flex-direction:row;','pop':'position:absolute;width:max-content;max-width:90%;','bubble':'width:fit-content;','bubble-max':'width:max-content;'}
cols={'-':'','1fr':'grid-template-columns:1fr;','m1':'grid-template-columns:minmax(0,1fr);','a1':'grid-template-columns:auto 1fr;','a1m':'grid-template-columns:auto minmax(0,1fr);'}
sib={'-':None,'avatar':'width:40px;aspect-ratio:1;','avatar-h':'height:40px;aspect-ratio:1;','pic':'max-height:60px;aspect-ratio:3;','pic-w':'width:50%;aspect-ratio:16/9;','icon':'width:24px;height:24px;flex-shrink:0;'}
gw={'-':'','max':'width:max-content;','fit':'width:fit-content;','grow':'flex:1;','full':'width:100%;'}
for (p,ps),(c,cs),(s,ss),(g,gs),(m,ms),k in itertools.product(par.items(),cols.items(),sib.items(),gw.items(),{'m0':'min-width:0;','none':''}.items(),('text','img','img100','table','scroll','word')):
    if ss and p in('block','col','sheet') and s in('avatar-h','pic-w'): continue
    kids=[[-1,ps,{}]]
    if ss: kids.append([0,ss,{}])
    i=len(kids); kids.append([0,'display:grid;'+cs+gs,{}])
    if c in('a1','a1m'): kids.append([i,'width:32px;height:32px;',{}])
    j=len(kids); kids.append([i,ms,{}]); put(kids,j,k); add(f'W/{p}/{c}/{s}/{g}/{m}/{k}',kids)
# margins in percent
for (p,ps),m,(d,ds),k,after in itertools.product(par.items(),('margin:0 5%;','margin-top:10%;','margin:5%;','margin-bottom:10%;','margin-left:10%;'),{'box':'','card':'padding:12px;','pic':'aspect-ratio:16/9;','grid':'display:grid;grid-template-columns:1fr 1fr;','w90':'width:90%;'}.items(),('text','img100','word'),('height:20px;','width:40px;aspect-ratio:1;')):
    kids=[[-1,ps,{}],[0,ds+m,{}]]; put(kids,1,k); kids.append([0,after,{}]); add(f'X/{p}/{m}/{d}/{k}/{after[:6]}',kids)
# tags and chips, with and without a grid in the row
for (p,ps),gap,n,w,g in itertools.product(par.items(),('gap:8px;','gap:4px 8px;',''),(3,9),('text','w60','mix'),(None,'display:grid;grid-template-columns:repeat(3,1fr);','display:grid;grid-template-columns:auto 1fr;','display:grid;grid-template-columns:repeat(3,minmax(0,1fr));')):
    kids=[[-1,ps,{}],[0,'flex-direction:row;flex-wrap:wrap;'+gap,{}]]
    def chip(at,i):
        if w=='w60' or w=='mix' and i%2: kids.append([at,'width:60px;height:20px;',{}])
        else: j=len(kids); kids.append([at,'padding:3px 8px;border:1px solid;',{}]); kids.append([j,T,{'text':'m'*(3+i%4)}])
    for i in range(n): chip(1,i)
    if g:
        a=len(kids); kids.append([1,g+gap,{}]); [chip(a,i) for i in range(3)]
    add(f'I/{p}/{gap}/{n}/{w}/{(g or "-")[:60]}',kids)
# avatars that overlap
for (p,ps),n,a,o,around in itertools.product(par.items(),(2,3,5),('width:40px;height:40px;','width:40px;aspect-ratio:1;','width:40px;height:40px;padding:2px;border:2px solid;','padding:8px;'),('margin-left:-8px;','margin-right:-8px;','margin-left:-12px;'),('row','grid','text')):
    kids=[[-1,ps,{}]]; at=0
    if around=='grid': kids.append([0,'display:grid;grid-template-columns:auto 1fr;',{}]); at=1
    i=len(kids); kids.append([at,'flex-direction:row;',{}])
    for q in range(n): kids.append([i,a+(o if q or 'right' in o else ''),{}])
    if around!='row': kids.append([at,T,{'text':'mmm mmmm mm'}])
    add(f'N/{p}/{n}/{a[:24]}/{o}/{around}',kids)
json.dump(out,open('z/common2.json','w')); print(len(out),collections.Counter(p['id'][0] for p in out),len({p['id'] for p in out}))
