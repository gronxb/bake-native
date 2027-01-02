# Right on the parent and wrong on the head, on pages of CSS that the build takes; each also as a page opened new.
import sys,json,collections,os,glob
P,HP,PP,L=sys.argv[1:5]; src=open(P+'/debug.py').read(); exec(src.split('with F.Thread')[0].replace('L,HP,PP=sys.argv[1:4]',''))
def load(v): return {int(k):r for f in glob.glob(f'{L}/o-{v}-mine-*') for l in open(f) for k,_,r in [l.rstrip('\n').partition('|')]}
H,M=load('head'),load('parent'); ok=lambda s:not any(s[3].values()); n=collections.Counter(); bads=[]; wr=rw=0; wrp=set(); inv=0
for s in H:
    if 'panic' in H[s] or 'panic' in M[s]: n['panic head' if 'panic' in H[s] else 'panic parent']+=1; continue
    a,b=steps(H[s]),steps(M[s]); hit=0
    for x,y in zip(a,b):
        for q,v in y[3].items():
            if v and not x[3].get(q,0): wr+=1; wrp.add(s)
        if not any(v&32 for v in y[3].values()):
            k=sum(1 for q,u in x[3].items() if u and not y[3].get(q,0)); rw+=k; hit|=k>0
    if hit: bads.append(s)
print('RATE pages',len(H),'right to wrong',rw,'texts on',len(bads),'pages; wrong to right',wr,'on',len(wrp),dict(n))
h,p=Serve(HP),Serve(PP); real=[]
for s in bads:
    a,d=steps(h.ask(s,'x')),steps(p.ask(s,'b')); b=steps(p.ask(s,'x'))
    bad=[i for i,(x,y) in enumerate(zip(a,b)) if not any(v&32 for v in y[3].values()) and any(u and not y[3].get(q,0) for q,u in x[3].items())]
    if all(any(a[i][3].get(q,0) and d[i][3].get(q,0) for q in a[i][3]) for i in bad): n['the parent is wrong on the same page opened new']+=1
    else: n['the parent is right there too']+=1; real.append(s)
print('RATE',dict(n),'seeds',real)
with F.ThreadPoolExecutor(4) as e:
    for t in e.map(lambda s:one(('path',s)),real[:24]): print(t[:7000],flush=True)
