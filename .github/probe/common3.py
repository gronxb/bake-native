# common3.py: a third set of ordinary screens, mixed at random from parts that the first two sets do not use in this way.
# M: 12,000 large screens, S: 12,000 small ones (one or two parts, one level less of boxes).
# Written before any result of the repairs that it judges. windows of 320, 375, 430 and 600, one in six from right to left.
import json,random,collections
T='font-size:10px;line-height:14px;display:block;'; N=12000; out=[]
def page(n,small):
    R=random.Random((71003+small)*1000003+n); c=R.choice; kids=[]
    def put(at,css,x=None): kids.append([at,css,x or {}]); return len(kids)-1
    gap=lambda: c(('','gap:6px;','gap:12px;','gap:10px 6px;')); pad=lambda: c(('','','padding:10px;','padding:6px 14px;'))
    pm=lambda: c(('','','','','margin:0 4%;','margin-top:6%;','margin:3%;','margin-bottom:8%;','margin-right:12%;','margin:2% 6%;','margin-left:5%;margin-top:5%;'))
    def text(at,css='',k=None): put(at,T+css,{'text':' '.join('m'*R.randint(1,5) for _ in range(k or c((1,2,6,30,70))))})
    def media(at,css=''):
        k=c(('ratio-w','ratio-max','ratio-h','pct','wide','fixed','square','fit'))
        r='aspect-ratio:'+c(('4/3','1','21/9','2','0.75'))+';'
        put(at,css+{'ratio-w':'width:%dpx;'%c((48,72,120))+r,'ratio-max':'max-height:%dpx;'%c((48,90))+r,'ratio-h':'height:%dpx;'%c((32,56))+r,'pct':'width:%s;'%c(('100%','40%','33%'))+r,'wide':'width:%dpx;'%c((520,760))+r,'fixed':'width:%dpx;height:%dpx;'%(c((20,64,140)),c((16,44))),'square':'width:36px;height:36px;flex-shrink:0;','fit':'width:fit-content;padding:5px;aspect-ratio:1;'}[k])
    def wide(at):
        k=c(('scroll','table','strip'))
        if k=='scroll': i=put(at,'overflow:auto;',{'scroll':True}); put(i,'width:640px;height:18px;')
        elif k=='table':
            i=put(at,'flex-direction:row;'); [put(i,'width:%dpx;height:14px;flex-shrink:0;'%w) for w in (110,90,150,130)]
        else:
            i=put(at,'flex-direction:row;overflow:auto;'+gap(),{'scroll':True}); [put(i,'width:96px;height:30px;flex-shrink:0;') for _ in range(6)]
    def leaf(at,css=''):
        k=c('ttmmw')
        if k=='t': text(at,css)
        elif k=='m': media(at,css)
        else: i=put(at,css); wide(i)
    def cell(at,depth):
        i=put(at,c(('','min-width:0;','min-width:0;'))+c(('','','flex:1;'))+pad()+c(('','',pm())))
        for _ in range(R.randint(1,2)): part(i,depth+1)
    def grid(at,depth):
        cols,k=c((('1fr 1fr',4),('repeat(3,1fr)',6),('auto 1fr',2),('1fr auto',2),('minmax(0,1fr) auto',2),('auto minmax(0,1fr) auto',3),('repeat(2,minmax(0,1fr))',4),('64px 1fr',2),('1fr 2fr',2),('1fr',2)))
        i=put(at,'display:grid;grid-template-columns:%s;'%cols+gap()+c(('','','','width:100%;','width:max-content;','width:fit-content;','flex:1;','align-self:flex-start;'))+pad()+pm())
        for _ in range(k): cell(i,depth) if depth<2 and R.random()<.45 else leaf(i,c(('','','min-width:0;')))
    def row(at,depth):
        i=put(at,'flex-direction:row;'+c(('','','flex-wrap:wrap;'))+c(('','align-items:center;','align-items:flex-start;','justify-content:space-between;'))+gap()+pad()+pm()+c(('','','','flex:1;')))
        for _ in range(R.randint(2,4)): cell(i,depth) if depth<2 and R.random()<.45 else leaf(i,c(('','','flex-shrink:0;')))
    def column(at,depth):
        i=put(at,c(('','display:block;','align-items:flex-start;','align-items:center;','flex:1;'))+gap()*0+pad()+pm())
        for _ in range(R.randint(1,3)): part(i,depth+1)
    def part(at,depth):
        if depth>=3: return leaf(at,pm())
        c((grid,row,column,lambda a,d: leaf(a,pm())))(at,depth)
    w=c((320,375,430,600)); rtl=n%6==0
    shape=c(('screen','screen','block','sheet','menu','menu-row','popover','bubble','fixed','corner'))
    root=put(-1,{'screen':'','block':'display:block;','sheet':'position:absolute;left:0;right:0;bottom:0;','menu':'position:absolute;top:20px;','menu-row':'position:absolute;flex-direction:row;','popover':'position:absolute;max-width:80%;','bubble':'width:fit-content;max-width:85%;','fixed':'position:fixed;','corner':'position:absolute;right:0;'}[shape]+pad())
    for _ in range(R.randint(1,2 if small else 3)): part(root,2 if small else 0)
    return {'id':f'{"MS"[small]}/{shape}/{n}/{w}/{"rtl" if rtl else "ltr"}','css':'body { margin: 0'+('; direction: rtl' if rtl else '')+' }','kids':kids,'w':w,'h':160}
out=[page(n,q) for q in(0,1) for n in range(N)]
json.dump(out,open('z/common3.json','w')); t=json.dumps([p['kids'] for p in out])
print(len(out),len({json.dumps([p['kids'],p['w']]) for p in out}),collections.Counter(p['id'].split('/')[1] for p in out),{k:sum(k in json.dumps(p['kids']) for p in out) for k in('aspect-ratio','display:grid','flex:1','position:absolute','width:max-content','%;','flex-wrap')},'boxes',sum(len(p['kids']) for p in out)/len(out))
