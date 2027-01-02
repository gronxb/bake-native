# judge.py LOGS HEAD-PROGRAM PARENT-PROGRAM NAME GLOB [how many to make small]: each answer of two commits against a page opened new.
import sys,glob,subprocess,collections,os
L,HP,PP,name,pat,small=sys.argv[1:7]; small=int(small)
def steps(line):
    out=[]
    for s in line.split('|'):
        f=s.split(',',5)
        if len(f)<6: return None
        out.append((int(f[0]),int(f[1]),int(f[2]),f[3],{w.rsplit(':',1)[0]:int(w.rsplit(':',1)[1])&63 for w in f[5].split()}))
    return out
def load(v):
    d={}
    for f in glob.glob(f'{L}/o-{v}-{pat}'):
        for l in open(f):
            k,_,rest=l.rstrip('\n').partition('|'); d[int(k)]=rest
    return d
PARTS=['text','pieces','accessibility','frame','look','one side only']
def judge(h,p):
    """right to wrong, wrong to right, new pages that differ, steps with more texts and with more calls where the parent was right"""
    a,b=steps(h),steps(p)
    if a is None or b is None or len(a)!=len(b): return None
    rw=[];wr=[];new=[];texts=[];calls=[];both=0;sent=[0,0];all_=[0,0];n=0;fewer=0
    for i,(x,y) in enumerate(zip(a,b)):
        n+=y[2]
        for q in set(x[4])|set(y[4]):
            u,v=x[4].get(q,0),y[4].get(q,0)
            for k in range(6):
                if u>>k&1 and not v>>k&1: rw.append((i,q,PARTS[k]))
                if v>>k&1 and not u>>k&1: wr.append((i,q,PARTS[k]))
                both+=u>>k&1 and v>>k&1
        if x[3]!=y[3]: new.append(i)
        ok=lambda s:not any(s[4].values())
        fine=ok(x) and ok(y) and (i==0 or ok(b[i-1]))
        if i and fine and x[0]>y[0]: texts.append((i,y[0],x[0]))
        if i and fine and x[1]>y[1]: calls.append((i,y[1],x[1]))
        if i: sent[0]+=y[0];sent[1]+=x[0];all_[0]+=y[1];all_[1]+=x[1]
    return dict(rw=rw,wr=wr,new=new,texts=texts,calls=calls,both=both,sent=sent,all=all_,n=n)
H,P=load('head'),load('parent'); seeds=sorted(set(H)&set(P)); R={}; stop=collections.Counter()
for s in seeds:
    if 'panic' in H[s] or 'panic' in P[s]: stop[('head stops' if 'panic' in H[s] else 'head runs')+', '+('parent stops' if 'panic' in P[s] else 'parent runs')]+=1; continue
    j=judge(H[s],P[s]); R[s]=j
T=lambda k:sum(len(r[k]) for r in R.values()); C=lambda k:[s for s in R if R[s][k]]
print(f'PAGES {name}: {len(seeds)} (head {len(H)}, parent {len(P)}), with an answer on both {len(R)}, stopped {dict(stop)}, answers of texts {sum(r["n"] for r in R.values())}')
print(f'  right to wrong {T("rw")} on {len(C("rw"))} pages, wrong to right {T("wr")} on {len(C("wr"))}, wrong on both {sum(r["both"] for r in R.values())}; new pages that differ {len(C("new"))}')
print(f'  by part, right to wrong {dict(collections.Counter(w[2] for r in R.values() for w in r["rw"]))}, wrong to right {dict(collections.Counter(w[2] for r in R.values() for w in r["wr"]))}')
print(f'  texts sent: parent {sum(r["sent"][0] for r in R.values())}, head {sum(r["sent"][1] for r in R.values())}; calls: parent {sum(r["all"][0] for r in R.values())}, head {sum(r["all"][1] for r in R.values())}')
print(f'  steps where the parent was right before and after: more texts on {len(C("texts"))} pages, more calls on {len(C("calls"))} pages')
for s in [s for s in seeds if 'panic' in H[s] and 'panic' not in P[s]][:20]: print('  HEAD ALONE STOPS',s)
class Serve:
    def __init__(s,exe): s.exe=exe; s.p=None
    def ask(s,seed,out):
        if s.p is None or s.p.poll() is not None: s.p=subprocess.Popen([s.exe,'--exact','rv_mine','--nocapture'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True,env={**os.environ,'RV_MODE':'serve','RV_KINDS':'1'})
        try: s.p.stdin.write(f'{seed} {out}\n'); s.p.stdin.flush()
        except BrokenPipeError: s.p=None; return 'panic'
        while True:
            l=s.p.stdout.readline()
            if not l: s.p.wait(); s.p=None; return 'panic'
            i=l.find('ANSWER ')
            if i>=0: return l[i+7:].rstrip('\n')
h,p=Serve(HP),Serve(PP)
import re
KI={v:{} for v in ('head','parent')}
for v in KI:
    for f in glob.glob(f'{L}/k-{v}-*'):
        for l in open(f):
            k,_,r=l.rstrip('\n').partition('|'); KI[v][int(k)]=[dict((w.rsplit(':',1)[0],int(w.rsplit(':',1)[1])) for w in x.split()) for x in r.split('|')]
off=collections.Counter()
for v in KI:
    for s in R:
        for x in KI[v].get(s,[])[1:]:
            for k,n in x.items(): off[v,k]+=n
for k in sorted({k for _,k in off}): print(f'KIND {k}: parent {off["parent",k]}, head {off["head",k]}')
sig=collections.defaultdict(list); total=collections.Counter()
for s in C('calls'):
    for i,_,_ in R[s]['calls']:
        h_,p_=KI['head'][s][i],KI['parent'][s][i]
        d=' '.join(f'{k}{h_.get(k,0)-p_.get(k,0):+d}' for k in sorted(set(h_)|set(p_)) if h_.get(k,0)!=p_.get(k,0))
        sig[re.sub(r'([+-])\d+',r'\1',d)].append(s); total[re.sub(r'([+-])\d+',r'\1',d)]+=1
same=collections.defaultdict(list)
for s in R:
    for i,(h_,p_) in enumerate(zip(KI['head'].get(s,[]),KI['parent'].get(s,[]))):
        if not i: continue
        for q in set(h_)|set(p_):
            if q.endswith('-same') and h_.get(q,0)!=p_.get(q,0):
                more=h_.get(q,0)>p_.get(q,0); whole=sum(h_.values())-sum(p_.values())
                same[q,'more here' if more else 'more on main','and more calls in the step' if whole>0 else 'and not more calls in the step'].append((s,i,h_.get(q,0)-p_.get(q,0)))
for g,v in sorted(same.items()): print('SAME VALUE AGAIN',*g,':',len({x[0] for x in v}),'pages,',sum(x[2] for x in v),'calls',v[:6])
for g,ss in sorted(sig.items(),key=lambda x:-len(x[1])): print(f'MORE CALLS {len(set(ss))} pages, {len(ss)} steps: {g} : {sorted(set(ss))[:8]}')
chosen=[('calls',s) for g,ss in sorted(sig.items(),key=lambda x:-len(x[1])) for s in sorted(set(ss),key=lambda s:len(H[s]))[:small]]+[('rw',s) for s in sorted(C('rw'),key=lambda s:len(H[s]))[:small*3]]
chosen+=[('same '+g[0],s) for g,v in sorted(same.items()) if g[1]=='more here' for s in sorted({x[0] for x in v},key=lambda s:len(H[s]))[:int(os.environ.get('RV_SAME','3'))]]
for kind,s in chosen:
    if True:
        rules,items,baked,ops=h.ask(s,'shape').split(' ')[:4]
        toks=[f't{k}' for k in range(3)]+[f'o{k}.{j}' for k,n in reversed(list(enumerate(ops.split(',')))) for j in range(int(n))]+[f'i{i}' for i in range(int(items)-1,0,-1)]+[f'r{i}' for i in range(int(rules)-1,-1,-1)]+['b']
        out=[]
        def bad(o):
            (a,_,ka),(b,_,kb)=h.ask(s,','.join(o) or '-').partition('\t'),p.ask(s,','.join(o) or '-').partition('\t')
            if kind.startswith('same ') and 'panic' not in a+b:
                n=lambda x:[sum(int(w.rsplit(':',1)[1]) for w in y.split() if w.rsplit(':',1)[0]==kind[5:]) for y in x.split('|')]
                return any(u>v for u,v in list(zip(n(ka),n(kb)))[1:])
            j=None if 'panic' in a or 'panic' in b else judge(a,b); return bool(j and j[kind])
        for _ in range(2):
            for t in toks:
                if t not in out and bad(out+[t]): out.append(t)
        open(f'{L}/small.txt','w').write(f'{s} {",".join(out) or "-"}\n')
        print(f'#### {kind} {s}: {R[s].get(kind,[])[:3]}')
        for who,exe in (('parent',PP),('head',HP)):
            r=subprocess.run([exe,'--exact','rv_mine','--nocapture'],capture_output=True,text=True,env={**os.environ,'RV_MODE':'list','RV_CALLS':'1','RV_IN':f'{L}/small.txt'})
            t=r.stdout.split('\n'); t=[x[:900] for x in t if x.strip() and not x.startswith(('running','test '))]
            if who=='head': t=[x for x in t if '->' in x or x.startswith('      ')]
            print(f'== {who}'); print('\n'.join(t)[:6000])
print('JUDGED',name)
