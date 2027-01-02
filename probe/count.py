import sys,glob,gzip,collections
def load(v):
    d={}
    for f in glob.glob(f'{sys.argv[1]}/o-{v}-mine-*'):
        try:
            for l in (gzip.open(f,'rt') if f.endswith('gz') else open(f)):
                k,_,r=l.partition('|')
                if l.endswith('\n') and r.strip(): d[int(k)]=r.rstrip('\n')
        except EOFError: pass
    return d
def steps(l):
    o=[]
    for s in l.split('|'):
        f=s.split(',',5); o.append((int(f[0]),int(f[1]),{w.rsplit(':',1)[0]:int(w.rsplit(':',1)[1])&63 for w in f[5].split()}))
    return o
H,M=load('head'),load('parent'); n=collections.Counter(); bad={}; wr=rw=0; wp=set(); hw=mw=0; whole=set(); st=0
for s in H.keys()&M.keys():
    if 'panic' in H[s] or 'panic' in M[s]: n['panic']+=1; continue
    try: a,b=steps(H[s]),steps(M[s])
    except Exception: n['broken line']+=1; continue
    n['pages']+=1; st+=len(a); hw+=any(any(x[2].values()) for x in a); mw+=any(any(x[2].values()) for x in b)
    n['texts head']+=sum(x[0] for x in a); n['texts main']+=sum(x[0] for x in b); n['calls head']+=sum(x[1] for x in a); n['calls main']+=sum(x[1] for x in b)
    for i,(x,y) in enumerate(zip(a,b)):
        for q,v in y[2].items():
            if v and not x[2].get(q,0): wr+=1; wp.add(s)
        if not any(v&32 for v in y[2].values()):
            for q,u in x[2].items():
                if u and not y[2].get(q,0): rw+=1; bad.setdefault(s,[]).append((i,q,u))
            if any(x[2].values()) and not any(y[2].values()): whole.add(s)
print('REAL head answers',len(H),'parent',len(M),dict(n),'steps',st); print('REAL right->wrong answers',rw,'pages',len(bad),'whole page right on main',len(whole),'| wrong->right',wr,'pages',len(wp),'| pages with any wrong: head',hw,'main',mw)
k=collections.Counter(frozenset(u for *_,u in v) for v in bad.values()); print({tuple(a):b for a,b in k.items()})
import json; json.dump({str(s):v[:6] for s,v in sorted(bad.items())},open(sys.argv[2],"w"))
