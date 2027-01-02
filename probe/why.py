# Each page that was right on the parent and is wrong on the head: also opened new, and with every changed line of text sent again (A).
import sys,json,collections,os
P,HP,PP,AP,L=sys.argv[1:6]; BAD=sys.argv[6]; exec(open(P+'/debug.py').read().split('with F.Thread')[0].replace('L,HP,PP=sys.argv[1:4]',''))
B=json.load(open(BAD)); S=[int(s) for s in B]
def worse(a,b): return [(i,q,u) for i,(x,y) in enumerate(zip(a,b)) if not any(v&32 for v in y[3].values()) for q,u in x[3].items() if u and not y[3].get(q,0)]
def part(ss):
    h,p,A=Serve(HP),Serve(PP),Serve(AP); o=[]
    for s in ss:
        r=[x.ask(s,k) for x,k in ((h,'x'),(p,'x'),(A,'x'),(h,'b'),(p,'b'))]
        if any('panic' in x for x in r): o.append((s,'panic',[],[])); continue
        a,b,c,hn,pn=map(steps,r); w=worse(a,b)
        if not w: o.append((s,'not seen again',[],[])); continue
        chance=all(pn[i][3].get(q,0) for i,q,_ in w); new=bool(worse(hn,pn))
        o.append((s,('main is wrong opened new' if chance else 'main is right opened new')+(', head wrong opened new' if new else ', only restored')+(', A right' if not worse(c,b) else ', A wrong'),w[:3],worse(c,b)[:3]))
    return o
with F.ThreadPoolExecutor(4) as e: R=[x for o in e.map(part,[S[k::4] for k in range(4)]) for x in o]
json.dump(R,open(L+'/why.json','w')); n=collections.Counter(x[1] for x in R)
for k,v in n.most_common(): print('WHY',v,k)
pick=[]; seen=collections.Counter()
for s,k,w,_ in sorted(R):
    if not w or 'main is wrong' in k: continue
    g=(k,w[0][2]); seen[g]+=1
    if seen[g]<=(2 if 'A wrong' in k else 1): pick.append((s,k))
for g,v in seen.most_common(): print('KIND',v,g)
pick.sort(key=lambda x:('A right' in x[1],x[0])); pick=pick[:28]; print('PICK',pick)
with F.ThreadPoolExecutor(4) as e:
    for t in e.map(lambda x:one(('path',x[0])),pick): print('\n'.join(l[:700] for l in t.split('\n'))[:9000],flush=True)
