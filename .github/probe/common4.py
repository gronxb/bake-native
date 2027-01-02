# common4.py: ordinary screens in layouts that the first two sets do not have. Written before the result of the last round was read.
# Windows of 344, 393, 412 and 820, and 412 from right to left.
import json,itertools,collections
out=[]; T='font-size:10px;line-height:14px;display:block;'; S='mmm mm'; M='mmmm mm mmmmm mmm mm mmmm mmm'; L=' '.join(['mm mmmm mmm m mmmmm mm mmm mmmm']*5); W='m'*46
class K:
    def __init__(s): s.k=[]
    def box(s,at,css='',x=None): s.k.append([at,css,x or {}]); return len(s.k)-1
    def text(s,at,t,css=''): return s.box(at,T+css,{'text':t})
def add(name,k):
    for w,d in((344,'ltr'),(393,'ltr'),(412,'ltr'),(412,'rtl'),(820,'ltr')): out.append({'id':f'{name}/{w}/{d}','css':'body { margin: 0'+('; direction: rtl' if d=='rtl' else '')+' }','kids':k.k,'w':w,'h':160})
P=itertools.product
# where a screen part stands: a page, a list, two columns, a dialog in the middle, a panel at the side, a toast
around={'page':['padding:20px;'],'list':['gap:1px;'],'two':['display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;padding:14px;'],'dialog':['position:fixed;top:0;left:0;right:0;bottom:0;align-items:center;justify-content:center;','width:86%;max-width:420px;padding:18px;'],'side':['position:absolute;top:0;right:0;bottom:0;max-width:78%;padding:12px;'],'toast':['position:absolute;left:12px;right:12px;bottom:12px;padding:10px;'],'float':['position:absolute;top:40px;right:16px;padding:8px;']}
def stand(name):
    k=K(); at=-1
    for css in around[name]: at=k.box(at,css)
    return k,at
texts={'s':S,'m':M,'l':L,'w':W}
# A. photo card: a picture, a title, a line with a face, a name and a badge
for a,(pn,pic),(tn,t),face,badge,card in P(around,{'hero':'width:100%;aspect-ratio:3/2;','tall':'aspect-ratio:4/5;','low':'width:100%;height:96px;','cap':'width:100%;aspect-ratio:3/2;max-height:110px;'}.items(),texts.items(),('width:28px;height:28px;flex-shrink:0;','width:28px;aspect-ratio:1;flex-shrink:0;'),('','padding:2px 7px;flex-shrink:0;'),('border:1px solid;overflow:hidden;','width:100%;')):
    k,at=stand(a)
    for _ in range(2 if a in('two','list') else 1):
        c=k.box(at,card); k.box(c,pic); b=k.box(c,'padding:12px;gap:6px;'); k.text(b,t); r=k.box(b,'flex-direction:row;align-items:center;gap:8px;'); k.box(r,face); n=k.box(r,'flex:1;min-width:0;'); k.text(n,M)
        if badge: q=k.box(r,badge); k.text(q,'mmm')
    add(f'A/{a}/{pn}/{tn}/{face[11:20]}/{bool(badge)}/{card[:5]}',k)
# B. a row of a list: something in front, two lines, something behind
for a,(f,fs),(m,ms),(tn,t),(e,es),al in P(around,{'photo':'width:56px;aspect-ratio:1;flex-shrink:0;','thumb':'width:88px;aspect-ratio:16/10;','dot':'width:8px;height:8px;align-self:center;'}.items(),{'fill':'flex:1;min-width:0;','fill-auto':'flex:1;','grid':'flex:1;min-width:0;display:grid;grid-template-columns:1fr auto;'}.items(),texts.items(),{'none':None,'price':'align-items:flex-end;flex-shrink:0;','switch':'width:44px;height:24px;flex-shrink:0;'}.items(),('align-items:center;','')):
    k,at=stand(a)
    for _ in range(2):
        r=k.box(at,'flex-direction:row;gap:12px;padding:9px 0;'+al); k.box(r,fs); c=k.box(r,ms); k.text(c,t); k.text(c,S)
        if es: q=k.box(r,es); e=='price' and (k.text(q,'mm.mm'),k.text(q,'mmm'))
    add(f'B/{a}/{f}/{m}/{tn}/{e}/{al[12:18]}',k)
# C. a head picture with words on it, and a row of actions below
for a,(pn,pic),(c,cs),(tn,t),n in P(around,{'wide':'width:100%;aspect-ratio:21/9;','box':'height:130px;','ratio':'aspect-ratio:2.4;'}.items(),{'low':'position:absolute;left:0;right:0;bottom:0;padding:10px;','mid':'position:absolute;top:30%;left:6%;max-width:70%;','corner':'position:absolute;top:8px;right:8px;padding:3px 6px;'}.items(),texts.items(),(2,4)):
    k,at=stand(a); h=k.box(at,'position:relative;'); k.box(h,pic); q=k.box(h,cs); k.text(q,t); r=k.box(at,'flex-direction:row;gap:10px;margin-top:12px;')
    for i in range(n): b=k.box(r,'flex:1;align-items:center;padding:8px 4px;'); k.text(b,'m'*(2+i))
    add(f'C/{a}/{pn}/{c}/{tn}/{n}',k)
# D. boxes that lie over each other: a card pulled up over a picture, a number on an icon, a pile of photos with a count
for a,(u,us),(tn,t),(z,zs),n in P(around,{'up20':'margin:-20px 16px 0;','up6':'margin:-20px 6% 0;','upw':'margin-top:-14px;width:90%;align-self:center;'}.items(),texts.items(),{'px':'width:32px;height:32px;','ratio':'width:32px;aspect-ratio:1;'}.items(),(3,4)):
    k,at=stand(a); k.box(at,'width:100%;aspect-ratio:5/2;'); c=k.box(at,us+'padding:12px;gap:8px;border:1px solid;'); k.text(c,t); r=k.box(c,'flex-direction:row;align-items:center;'); [k.box(r,zs+'flex-shrink:0;border:2px solid;'+('margin-left:-10px;' if i else '')) for i in range(n)]; k.text(r,'+mm','margin-left:6px;'); i=k.box(r,'position:relative;width:24px;height:24px;margin-left:auto;'); j=k.box(i,'position:absolute;top:-5px;right:-5px;padding:0 4px;'); k.text(j,'m')
    add(f'D/{a}/{u}/{tn}/{z}/{n}',k)
# E. grids: pictures, numbers, a form, a table of prices
for a,(g,gs),(c,cs),(tn,t),h in P(around,{'g3':'grid-template-columns:repeat(3,1fr);gap:3px;','g2':'grid-template-columns:1fr 1fr;gap:12px;','form':'grid-template-columns:96px 1fr;gap:8px 14px;','price':'grid-template-columns:1fr auto;gap:4px 16px;','g3m':'grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;','auto':'grid-template-columns:auto auto 1fr;gap:8px;'}.items(),{'tile':'aspect-ratio:1;','stat':'padding:10px;border:1px solid;','cut':'min-width:0;overflow:hidden;','mix':None}.items(),texts.items(),('','S')):
    k,at=stand(a)
    if h: k.text(at,M,'margin-bottom:10px;')
    q=k.box(at,'display:grid;'+gs)
    for i in range(6):
        if c=='tile': k.box(q,cs)
        elif c=='mix' and i%2: k.box(q,'height:30px;border:1px solid;')
        else: b=k.box(q,cs or ''); k.text(b,t if i in(1,2) else S); c=='stat' and k.text(b,'mm')
    add(f'E/{a}/{g}/{c}/{tn}/{h}',k)
# F. an article: paragraphs, a figure and a quote with margins in percent
for a,(q,qs),(f,fs),(tn,t),(b,bs) in P(around,{'q8':'margin:12px 8%;','q0':'margin:0 0 7% 7%;padding-left:10px;border-left:3px solid;','qv':'margin:5% 0;'}.items(),{'fig':'margin:4% 0;','fig-w':'margin:0 auto 4%;width:80%;','fig-px':'margin:16px 0;'}.items(),texts.items(),{'col':'','block':'display:block;'}.items()):
    k,at=stand(a); c=k.box(at,bs); k.text(c,M); g=k.box(c,fs); k.box(g,'width:100%;aspect-ratio:16/10;'); k.text(g,S,'margin-top:6px;'); z=k.box(c,qs); k.text(z,t); k.text(c,L)
    add(f'F/{a}/{q}/{f}/{tn}/{b}',k)
# G. a talk: bubbles at both sides, one with a picture, one with a card of a link
for a,mx,(tn,t),(p,ps),pad in P(around,('max-width:75%;','max-width:260px;','max-width:82%;min-width:60px;'),texts.items(),{'photo':'width:180px;aspect-ratio:4/3;','full':'width:100%;aspect-ratio:4/3;','link':None}.items(),('padding:8px 12px;','padding:0;')):
    k,at=stand(a)
    for side,x in(('flex-start',t),('flex-end',M),('flex-end',None)):
        b=k.box(at,f'align-self:{side};margin-bottom:8px;{mx}{pad}')
        if x: k.text(b,x)
        elif ps: k.box(b,ps); k.text(b,S)
        else: l=k.box(b,'flex-direction:row;gap:8px;border:1px solid;'); k.box(l,'width:48px;aspect-ratio:1;flex-shrink:0;'); m=k.box(l,'min-width:0;'); k.text(m,M); k.text(m,S)
    add(f'G/{a}/{mx}/{tn}/{p}/{pad}',k)
# H. tabs, filters and steps: rows that wrap or scroll, with a grid of choices below
for a,(r,rs),n,(tn,t),(g,gs) in P(around,{'wrap':'flex-wrap:wrap;gap:6px;','scroll':'overflow:auto;gap:6px;','even':'justify-content:space-between;'}.items(),(3,7),{'s':S,'m':M}.items(),{'none':None,'pick':'grid-template-columns:repeat(2,1fr);gap:8px;','pick-max':'grid-template-columns:repeat(2,auto);gap:8px;width:max-content;','pick-fit':'grid-template-columns:auto 1fr;gap:8px;width:fit-content;'}.items()):
    k,at=stand(a); q=k.box(at,'flex-direction:row;'+rs,{'scroll':True} if r=='scroll' else {})
    for i in range(n): b=k.box(q,'padding:5px 11px;border:1px solid;'+('flex-shrink:0;' if r=='scroll' else '')); k.text(b,'m'*(2+i%5))
    if gs:
        d=k.box(at,'display:grid;margin-top:12px;'+gs)
        for i in range(4): b=k.box(d,'padding:6px;border:1px solid;'); k.text(b,t if i==1 else S)
    add(f'H/{a}/{r}/{n}/{tn}/{g}',k)
json.dump(out,open('z/common4.json','w')); print(len(out),collections.Counter(p['id'][0] for p in out),len({p['id'] for p in out}),sum(len(p['kids']) for p in out)/len(out))
