import sys,subprocess,os,concurrent.futures as F
L,HP,PP=sys.argv[1:4]
CASES=[('path',s) for s in [5017110, 5029743, 5040072, 5055161, 5092598, 5103145, 5110339, 5121039, 5136293, 5140377, 5180509, 5194576, 5215006, 5221630, 5241602, 5242915, 5247375, 5250042, 5250257, 5255786, 5259697]]+[('calls',s) for s in [5000079, 5023295, 5053302, 5076917, 5103338, 5128795, 5149937, 5179327, 5200054, 5226199, 5252342]]
def steps(l):
    return [(int(f[0]),int(f[1]),f[3],{w.rsplit(':',1)[0]:int(w.rsplit(':',1)[1])&63 for w in f[5].split()}) for f in (s.split(',',5) for s in l.split('|'))]
class Serve:
    def __init__(s,exe): s.exe=exe; s.p=None
    def ask(s,seed,out):
        if s.p is None: s.p=subprocess.Popen([s.exe,'--exact','rv_mine','--nocapture'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True,env={**os.environ,'RV_MODE':'serve'})
        s.p.stdin.write(f'{seed} {out}\n'); s.p.stdin.flush()
        while True:
            l=s.p.stdout.readline()
            if not l: s.p=None; return 'panic'
            i=l.find('ANSWER ')
            if i>=0: return l[i+7:].rstrip('\n')
def bad(kind,a,b):
    if 'panic' in a or 'panic' in b: return []
    x,y=steps(a),steps(b); ok=lambda s:not any(s[3].values()); out=[]
    for i,(h,p) in enumerate(zip(x,y)):
        if kind=='path':
            # the whole page of the parent is right before and now; the head is wrong
            if ok(p) and not ok(h) or (not any(v&32 for v in p[3].values()) and any(v and not p[3].get(q,0) for q,v in h[3].items())): out.append((i,h[3]))
        elif i and ok(p) and ok(h) and ok(y[i-1]) and ok(x[i-1]) and h[1]>p[1]: out.append((i,p[1],h[1],p[0],h[0]))
    return out
def one(c):
    kind,s=c; h,p=Serve(HP),Serve(PP); rules,items,baked,ops=h.ask(s,'shape').split(' ')[:4]
    toks=[f't{k}' for k in range(3)]+[f'o{k}.{j}' for k,n in reversed(list(enumerate(ops.split(',')))) for j in range(int(n))]+[f'i{i}' for i in range(int(items)-1,0,-1)]+[f'r{i}' for i in range(int(rules)-1,-1,-1)]+['b']
    out=[]; test=lambda o:bad(kind,h.ask(s,','.join(o) or '-'),p.ask(s,','.join(o) or '-'))
    first=test([])
    for _ in range(2):
        for t in toks:
            if t not in out and test(out+[t]): out.append(t)
    f=f'{L}/small-{kind}-{s}.txt'; open(f,'w').write(f'{s} {",".join(out) or "-"}\n'); r=[f'#### {kind} {s}: at first {first[:2]}, small {test(out)[:3]}']
    for who,exe in (('parent',PP),('head',HP)):
        t=subprocess.run([exe,'--exact','rv_mine','--nocapture'],capture_output=True,text=True,env={**os.environ,'RV_MODE':'list','RV_IN':f}).stdout.split('\n')
        t=[x[:1500] for x in t if x.strip() and not x.startswith(('running','test '))]
        if who=='head': t=[x for x in t if '-> sent' in x or x.startswith('      ')]
        r+=[f'== {who} '+' '.join(f'{a[0]}/{a[1]}' for a in steps((h if who=='head' else p).ask(s,",".join(out) or '-')))]+t
    return '\n'.join(r)
with F.ThreadPoolExecutor(4) as e:
    for t in e.map(one,CASES): print(t,flush=True)
