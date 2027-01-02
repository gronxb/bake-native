# Each page with a difference, also as a page that is opened new instead of restored ("b" left out): does the parent do the same there?
import sys,json,collections,os
P,HP,PP=sys.argv[1:4]; sys.argv=['x','/tmp-none',HP,PP]
src=open(P+'/debug.py').read().split('def bad(')[0]; exec(src.replace('L,HP,PP=sys.argv[1:4]',''))
S=json.load(open(P+'/seeds.json')); M=json.load(open(P+'/small.json')); ok=lambda s:not any(s[3].values())
h,p=Serve(HP),Serve(PP)
def go(seed,out,env=None): 
    a,b,c,d=(steps(x.ask(seed,o)) for x,o in ((h,out),(p,out),(h,out+',b'),(p,out+',b'))); return a,b,c,d
print('SMALL: head restored / parent restored / head opened new / parent opened new; W is a wrong step')
for s,o in M.items():
    r=go(s,o); print('SMALL',s,' | '.join(' '.join(f'{x[0]}/{x[1]}{"" if ok(x) else "W"}' for x in v) for v in r))
n=collections.Counter(); rest=[]
for s in S['path']:
    a,b,c,d=go(s,'x'); bad=[i for i,(x,y) in enumerate(zip(a,b)) if not ok(x) and (ok(y) or any(u and not y[3].get(q,0) for q,u in x[3].items()))]
    same=all(a[i][3]==d[i][3] for i in bad); n['the parent is wrong in the same way on the page opened new' if same else 'the parent is not' ]+=1
    if not same: rest.append((s,[(i,a[i][3],b[i][3],d[i][3]) for i in bad][:2]))
print('PATHS',dict(n)); 
for x in rest: print('  REST',x)
for k in ('calls','old'):
    n=collections.Counter(); rest=[]; more=collections.Counter()
    if k=='old': h.p and h.p.kill(); p.p and p.p.kill(); h.p=p.p=None; os.environ['RV_NOC']='1'
    for s in S[k]:
        a,b,c,d=go(s,'x')
        st=[i for i in range(1,len(a)) if all(map(ok,(a[i],b[i],a[i-1],b[i-1]))) and a[i][1]>b[i][1]]
        good=all(a[i][1]<=d[i][1] for i in st); restored=a!=c or b!=d
        n[('restored' if restored else 'opened new')+(', no more than the parent on the page opened new' if good else ', more than the parent also there')]+=1
        if not good: rest.append((s,[(i,b[i][:2],a[i][:2],d[i][:2],c[i][:2]) for i in st if a[i][1]>d[i][1]][:3]))
    print('CALLS',k,dict(n)); 
    for x in rest[:25]: print('  REST (step, parent, head, parent new, head new: texts/calls)',x)
