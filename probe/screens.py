import sys,collections
def rd(f): return {tuple(l[7:].split('|')[:2]):l.rstrip().split('|')[2:] for l in open(f) if l.startswith('SCREEN ')}
p,h=rd(sys.argv[1]),rd(sys.argv[2]); assert p.keys()==h.keys(),'other screens'
T=collections.defaultdict(lambda:[0]*9)
for k in p:
    a,b=p[k],h[k]
    if len(a)<3: T[k[1]][8]+=1; continue
    t=T[k[1]]; t[0]+=1; t[1]+=a[0]!=b[0]; t[2]+=a[1]!=b[1]
    if a[1]!='-': ra,rb=a[0]==a[1],b[0]==b[1]; t[3]+=ra and not rb; t[4]+=rb and not ra; (ra and not rb) and print('RIGHT->WRONG',k)
    t[5]+=int(a[2]); t[6]+=int(b[2]); t[7]+=int(b[3])-int(a[3])
    if int(b[3])>int(a[3]): print('MORE CALLS',k,a[3],b[3])
for k,t in T.items(): print('STEP %-18s screens %d, drawn differently %d, new page differs %d, right->wrong %d, wrong->right %d, set_text %d -> %d, calls %+d, not loaded %d'%((k,)+tuple(t)))
