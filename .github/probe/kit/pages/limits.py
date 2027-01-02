# limits: limits and a ratio beside a size that the style names but that gives no number (50% without a height around it, max-content),
# and flex boxes that get a size from the box around them. Every combination, no seed.
import itertools,json,os
D=os.environ.get('OUT','sets')+'/'; out=[]; CSS='body{margin:0}'
def page(outer,box,inner): out.append({'id':f'l{len(out)}','w':390,'h':160,'css':CSS,'kids':[[-1,outer,{}],[0,box,{}]]+[[1,s,{}] for s in inner]+[[0,'width:9px;height:9px',{}]]})
# The first two are the pages that the review asked for.
page('','width:100px;height:50%;aspect-ratio:1;min-width:150px',['width:20px;height:10px'])
page('','height:80px;max-width:50px;aspect-ratio:1',['width:20px;height:10px'])
OUT=['','align-items:flex-start','height:120px','flex-direction:row','flex-direction:row;align-items:flex-start','flex-direction:row;height:120px','display:block','display:grid','display:grid;justify-items:start;align-items:start','position:relative;width:300px;height:120px']
SHOW=['','flex-direction:row;','display:block;','display:grid;']; IN=[[],['width:20px;height:10px'],['width:180px;height:130px;flex-shrink:0']]
LIM=['min-width:150px','max-width:50px','min-height:150px','max-height:50px']
for o,s,i,l,(w,h) in itertools.product(OUT,SHOW,IN,LIM,[('100px','50%'),('50%','50%'),('100px','max-content'),('max-content','100px'),('min-content','100px'),('100px','fit-content'),('auto','50%'),('auto','max-content'),('max-content','auto'),('100px','100px')]):
    page(o,s+('position:absolute;' if 'relative' in o else '')+f'width:{w};height:{h};aspect-ratio:1;{l}',i)
# The box around it gives a size: it stretches it, lets it grow or lets it shrink.
for o,s,i,l,r,z,g in itertools.product(OUT,SHOW,IN[:2],LIM,['0.5','2'],['height:80px','width:80px','height:80px;width:80px'],['','flex:1;','flex-grow:1;','align-self:stretch;','flex-shrink:0;']):
    page(o,s+('position:absolute;' if 'relative' in o else '')+f'{z};aspect-ratio:{r};{l};{g}',i)
json.dump(out,open(D+'charts-limits.json','w')); print(len(out))
