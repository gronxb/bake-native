# compare.py <out>: each value of each page, before and after the change, beside Chromium. 1.01 px.
# lost: right before, wrong now. up: wrong before, right now. Places and sizes at the start, the range x and y, places after a scroll.
import collections,glob,json,os,sys
O=sys.argv[1]; rd=lambda f:{l.split('\t',1)[0]:json.loads(l.split('\t',1)[1]) for l in open(f) if l[0]!='#'}
near=lambda a,b:all(abs(x-y)<=1.01 for x,y in zip(a,b)); lost=[]
def values(c,b,n):
    l,r=(c['win'][x]+c['bd'][x]+c['rt'][x] for x in(0,1)); w=[l if abs(l)>abs(r)+.01 else r,c['win'][2]+c['bd'][2]+c['rt'][2]]
    for x in(0,1): yield 'range '+'xy'[x],0,[w[x]],[b['lim'][x]],[n['lim'][x]]
    for j,u in enumerate(c['box']):
        if u and b['box'][j] and n['box'][j]: yield 'range of a box',j,u,b['box'][j],n['box'][j]
    for q,name in(('a','start'),('w','after a scroll')):
        for j,u in enumerate(c[q]):
            if u and b[q][j] and n[q][j]: yield name,j,u,b[q][j],n[q][j]
def charts(c,b,n):
    for q,name,t in(('a','start',slice(2,4)),('a','start',slice(0,2)),('lim','range',slice(0,2)),('e','at the end',slice(0,2))):
        for j,u in enumerate(c[q]): yield name,j,u[t],b[q][j][t],n[q][j][t]
for f in sorted(glob.glob(f'{O}/before-*.tsv')):
    s=os.path.basename(f)[7:-4]; C={}; [C.update(rd(g)) for g in glob.glob(f'{O}/ref-{s}-[0-9]*.tsv')]; B,N=rd(f),rd(f'{O}/after-{s}.tsv'); T=collections.Counter(); pages=set()
    assert C and set(C)==set(B)==set(N),(s,len(C),len(B),len(N))
    # The tools read a range in `direction: rtl` right: 100px in a box of 66px go 34px.
    if s=='charts-edges':
        for side in(C,B,N): assert near([34,0],side['d9000']['lim'][1]),('rtl',side['d9000'])
    for k in C:
        bad=[x for x in(B[k],N[k]) if isinstance(x,dict) and 'panic' in x]
        if bad: print('PANIC',s,k,bad[0]); continue
        rows=[(0,v) for v in charts(C[k],B[k],N[k])] if s.startswith('charts') else [(i,v) for i,c in enumerate(C[k]) for v in values(c['n'],B[k][0][i],N[k][0][i])]
        for i,(name,j,u,x,y) in rows:
            a,b=near(u,x),near(u,y)
            if a and not b: T[name,'lost']+=1; pages.add(k); lost.append([s,k,i,name,j,u,x,y])
            if b and not a: T[name,'up']+=1
    print(s,len(C),'pages,',len(pages),'with a lost value |',', '.join(f"{n} {T[n,'lost']} lost {T[n,'up']} up" for n in sorted({n for n,_ in T})))
json.dump(lost,open(f'{O}/lost.json','w')); print('each lost value: lost.json (set, page, state, kind, box, Chromium, before, now)')
