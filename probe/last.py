# The pages not yet made small; and the pages with a text of one line break, with letters before that break.
import sys,os
P,HP,PP,L=sys.argv[1:5]; exec(open(P+'/debug.py').read().split('with F.Thread')[0].replace('L,HP,PP=sys.argv[1:4]',''))
N=[8006527,8033995,8300336,8333983,8624099,8414742,8373534,8339168]
with F.ThreadPoolExecutor(4) as e:
    for t in e.map(lambda s:one(('path',s)),[8414742,8373534,8339168,8081978]): print('\n'.join(l[:1200] for l in t.split('\n'))[:9000],flush=True)
os.environ['RV_SWAP']='\\n=>words\\n'; h,p=Serve(HP),Serve(PP)
for s in N: a,b=h.ask(s,'x'),p.ask(s,'x'); print('SWAP',s,bad('path',a,b)[:2],'main wrong',[(i,x[3]) for i,x in enumerate(steps(b)) if any(x[3].values())][:2])
