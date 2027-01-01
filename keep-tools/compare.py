import sys,collections
D=sys.argv[1]
START=lambda d:'R' if d else 'L'
def chrom(w,d): return {'start':START(d),'justify':START(d),'end':START(1-d),'left':'L','right':'R','center':'C','initial':START(d)}[w]
rule=lambda n,d: {1:'C',2:START(1-d)}.get(n,START(d))
raw=lambda n:{1:'C',2:'R'}.get(n,'L')
def load(f):
    S={};C={}
    for l in open(f'{D}/{f}'):
        p=l.rstrip('\n').split('|')
        if p[0]=='S': S[tuple(p[1:8])]=p[8:]
        else: C[tuple(p[1:6])]=tuple(map(int,p[6:]))
    return S,C
def sides(v,base,d):
    t,tr,f,fr=map(int,v[:4]); o={'ios text':rule(t,d),'android text':rule(t,d),'wasm text':raw(tr),'wasm/desktop field':raw(fr)}
    if base: o['ios field']={1:'C',2:'R'}.get(f,START(d))
    else: o['ios field']=rule(f,d)
    for ph in (0,1):
        if base: a={1:'C',2:START(1-ph)}.get(f,START(ph))
        else: a={4:START(1-ph),5:START(ph)}.get(f) or rule(f,d)
        o[f'android field, phone {"rtl" if ph else "ltr"}']=a
    if v[4]!='-': o['paragraph']=v[4]
    return o
def want(k,field):
    css,pd,d,pc,oc,ps,os=k; d=int(d)
    parent=ps or (pc or 'start')
    w=os or (parent if oc in('inherit','unset') else oc or ('start' if field else parent))
    return chrom(w,d),w
def cmp(name,a,b,showmax=6):
    (A,CA),(B,CB)=load(a),load(b); assert A.keys()==B.keys()
    res=collections.defaultdict(collections.Counter); ex=collections.defaultdict(list)
    for k,v in A.items():
        d=int(k[2]); x=sides(v,True,d); y=sides(B[k],False,d)
        for h in x:
            c,w=want(k,'field' in h); same=x[h]==y[h]
            r='same' if same else 'AWAY' if x[h]==c else 'became right' if y[h]==c else 'moved, still wrong'
            if r=='same' : r='same, right' if x[h]==c else 'same, wrong (justify)' if w=='justify' else 'same, wrong'
            res[h][r]+=1
            if r in('AWAY','moved, still wrong'): ex[h,r].append((k,x[h],y[h],c))
    print('##',name,len(A),'states')
    for h,c in res.items(): print('  ',h,dict(c))
    for h,e in ex.items():
        print('   >',h,len(e)); [print('      ',i) for i in e[:showmax]]
    more=[(k,CA[k],CB[k]) for k in CA if k in CB and CB[k][0]>CA[k][0]]
    unmoved=[m for m in more if chrom(m[0][3],int(m[0][0]))==chrom(m[0][4],int(m[0][0]))]
    allc=[(k,CA[k],CB[k]) for k in CA if k in CB and CB[k][1]>CA[k][1] and CB[k][0]<=CA[k][0]]
    less=sum(CB[k][0]<CA[k][0] for k in CA if k in CB)
    print('   calls: changes',len(CA),'more SetText',len(more),'of them without a new side',len(unmoved),'| fewer',less,'| more calls of another kind',len(allc))
    for m in more: print('      more',m)
    for m in allc[:4]: print('      other',m)
cmp('old bundle: base -> new','base.oldw','new.oldw')
cmp('old bundle: base -> dbe630cea9e6','base.oldw','old.oldw',3)
cmp('new bundle: base with its own numbers -> new','base.oldw','new.neww')
import filecmp
# Of the rows with an old number that the version before had made right: how many go back to the side of the parent?
(A,_),(O,_),(N,_)=load('base.oldw'),load('old.oldw'),load('new.oldw')
T=collections.defaultdict(collections.Counter); pair=collections.Counter()
for k in A:
    if not(k[5] or k[6]): continue
    d=int(k[2]); a,o,n=sides(A[k],True,d),sides(O[k],False,d),sides(N[k],False,d)
    for h in a:
        c,w=want(k,'field' in h)
        if a[h]==o[h]: continue
        r='made right before' if o[h]==c else 'made wrong before' if a[h]==c else 'moved, wrong both times'
        T[h][r]+=1
        if o[h]==c: T[h]['  made right, now back at the parent' if n[h]==a[h] else '  made right, still right' if n[h]==c else '  made right, now elsewhere']+=1
        if o[h]==c and n[h]==a[h]: pair[h,w,d]+=1
        if a[h]==c: T[h]['  made wrong, now '+('right' if n[h]==c else 'WRONG')]+=1
print('## old numbers, version before against this one')
for h,c in T.items(): print('  ',h,dict(c))
print('   the rows that go back, by host, word and direction:',dict(pair))
for t in ('base','v0160'):
    a,b=load(f'{t}.oldw')[0],load(f'{t}.neww')[0]
    print('## an older core',t,'reads the new numbers as the old ones:',len(a),'states,',sum(a[k]!=b[k] for k in a),'differ')
    assert a==b
