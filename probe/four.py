import sys,glob,collections
L=sys.argv[1]
def load(v):
    d={}
    for f in glob.glob(f'{L}/o-{v}-mine-*'):
        for l in open(f):
            k,_,r=l.rstrip('\n').partition('|'); d[int(k)]=r
    return d
def steps(a):
    o=[]
    for s in a.split('|'):
        f=s.split(',',5)
        if len(f)<6: return None
        o.append({w.rsplit(':',1)[0]:int(w.rsplit(':',1)[1])&63 for w in f[5].split()})
    return o
A={v:load(v) for v in ('main','new','main0','new0')}
c=collections.Counter(); left=[]; alone=[]; worse=[]
rw=lambda h,p:any(b&~p.get(q,0) for q,b in h.items())
for s in sorted(A['main']):
    S={v:steps(A[v].get(s,'panic')) for v in A}
    if None in S.values(): c['stopped']+=1; continue
    c['pages']+=1; page=[False]*3
    for k in range(len(S['main'])):
        m,n,m0,n0=(S[v][k] for v in ('main','new','main0','new0'))
        if rw(n,m):
            c['steps right to wrong']+=1; page[0]=True
            if any(m.values()): c['  of them main has another wrong place in the same step']+=1
            else: c['  of them main has no wrong place in that step']+=1; alone.append((s,k-1)); page[1]=True
        if rw(n0,m0): c['steps right to wrong, each size noticed']+=1; page[2]=True; left.append((s,k-1))
    for i,t in enumerate(('pages right to wrong','pages where main is fully right in such a step','pages right to wrong, each size noticed')): c[t]+=page[i]
for k,v in sorted(c.items()): print('FOUR',k,v)
print('FOUR MAIN FULLY RIGHT',alone[:60]); print('FOUR LEFT WITH EACH SIZE NOTICED',left[:60])
