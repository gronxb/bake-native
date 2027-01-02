# common.py: ordinary shapes of apps around the repairs W (min-width), X (margins in percent), I (a grid in a row that wraps), N (negative margins)
import json,itertools
out=[]
def page(name,kids): out.append({'id':name,'css':'body { margin: 0 }','kids':kids,'w':280,'h':160})
T='font-size:10px;line-height:14px;display:block;'
def cont(c,at):
    return {'box140':[[at,'width:140px;height:10px;',{}]],'box470':[[at,'width:470px;height:10px;',{}]],'long':[[at,T,{'text':'mm mmm mm mmmm mm mmm mm mmmm mm mmm mm mmmm mm mm'}]],'word':[[at,T,{'text':'mmmmmm'}]]}[c]
outer={'row':'flex-direction:row;','abs-row':'position:absolute;flex-direction:row;','card':'flex-direction:row;padding:12px;gap:8px;','col':''}
sib={'-':None,'icon':'width:40px;height:20px;flex-shrink:0;','w60':'width:60px;height:20px;','w200':'width:200px;height:20px;','grow':'flex:1;height:20px;'}
cols={'-':'','auto':'grid-template-columns:auto;','1fr':'grid-template-columns:1fr;','a1':'grid-template-columns:auto 1fr;','2fr':'grid-template-columns:repeat(2,1fr);','2m':'grid-template-columns:repeat(2,minmax(0,1fr));','40':'grid-template-columns:40px 1fr;'}
gw={'-':'','full':'width:100%;','max':'width:max-content;','fit':'width:fit-content;','flex1':'flex:1;','min0':'min-width:0;'}
for (o,os),(s,ss),(c,cs),(g,gs),(m,ms),k in itertools.product(outer.items(),sib.items(),cols.items(),gw.items(),{'m0':'min-width:0;','m40':'min-width:40px;','none':''}.items(),('box140','box470','long','word')):
    kids=[[-1,os,{}]]
    if ss: kids.append([0,ss,{}])
    i=len(kids); kids.append([0,'display:grid;'+cs+gs,{}])
    for _ in range(1 if c in('-','auto','1fr') else 2):
        j=len(kids); kids.append([i,ms,{}]); kids+=cont(k,j)
    page(f'W/{o}/{s}/{c}/{g}/{m}/{k}',kids)
wrap={'abs':'position:absolute;','fixed':'position:fixed;','fit':'width:fit-content;','plain':'','row':'flex-direction:row;','start':'align-items:flex-start;'}
mar={'mt':'margin-top:4%;','mb':'margin-bottom:5%;','my':'margin:5% 0;','mx':'margin:0 5%;','ml':'margin-left:10%;','all':'margin:4%;'}
sec={'box':'height:20px;width:50px;','ratio':'aspect-ratio:2;width:100%;','ratio-fit':'width:fit-content;aspect-ratio:1;','grid':'display:grid;grid-template-columns:repeat(3,1fr);','img':'width:100%;aspect-ratio:16/9;max-height:90px;'}
for (w,ws),(m,ms),(s,ss),k,inner in itertools.product(wrap.items(),mar.items(),sec.items(),('box140','box470','long','word'),('flex','block','one','sub')):
    d={'flex':'','block':'display:block;','one':'padding:8px;','sub':''}[inner]; kids=[[-1,ws,{}]]
    if inner=='sub': kids.append([0,'',{}])
    a=len(kids); kids.append([0 if inner!='sub' else 1,d+ms,{}]); kids+=cont(k,a); b=len(kids); kids.append([0,ss,{}])
    if s=='grid': kids+=[[b,T,{'text':'mm'}],[b,T,{'text':'mmm'}],[b,T,{'text':'mm'}]]
    if s=='ratio-fit': kids+=[[b,T,{'text':'mm'}]]
    page(f'X/{w}/{m}/{s}/{k}/{inner}',kids)
gc={'3':'repeat(3,1fr)','2':'1fr 1fr','1a':'1fr auto','2m':'repeat(2,minmax(0,1fr))','auto':'auto auto'}
for al,gap,(c,cs),(g,gs),k,s,o in itertools.product(('','align-items:flex-start;'),('','gap:8px;'),gc.items(),{k:v for k,v in gw.items()}.items(),('w50','w140','long','word'),(None,'width:40px;height:10px;'),('','position:absolute;','padding:12px;')):
    kids=[[-1,al+o,{}],[0,'flex-direction:row;flex-wrap:wrap;'+gap,{}]]
    if s: kids.append([1,s,{}])
    i=len(kids); kids.append([1,'display:grid;'+f'grid-template-columns:{cs};'+gs+gap,{}])
    for _ in range(3 if c=='3' else 2): kids.append([i,'width:50px;height:10px;',{}] if k=='w50' else [i,'width:140px;height:10px;',{}] if k=='w140' else cont(k,i)[0])
    kids.append([1,'height:12px;width:30px;',{}]); page(f'I/{"start" if al else "-"}/{"gap" if gap else "-"}/{c}/{g}/{k}/{"sib" if s else "-"}/{o[:3] or "-"}',kids)
for o,m,p,k,d in itertools.product(('','position:absolute;','overflow:hidden;','padding:12px;','flex-direction:row;'),('margin-left:-8px;','margin:0 -12px;','margin-top:-8px;','margin:-4px;'),('','padding:8px;','padding:4px 12px;border:1px solid;'),('box140','long','word'),('','display:block;','display:grid;grid-template-columns:1fr auto;','width:100%;')):
    kids=[[-1,o,{}],[0,'height:20px;',{}],[0,m+p+d,{}]]+cont(k,2); page(f'N/{o[:9]}/{m}/{p[:9]}/{k}/{d[:16]}',kids)
json.dump(out,open('z/common.json','w')); import collections; print(len(out),collections.Counter(p['id'][0] for p in out))
