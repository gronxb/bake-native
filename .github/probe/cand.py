# cand.py <dir of programs> <cand.json>: pages where a wrong change gives other places, made as small as they can be
import json,sys,subprocess,os,re,collections
B,src=sys.argv[1:]; J=json.load(open(src)); T=os.environ['RUNNER_TEMP']
def run(who,pages):
    json.dump([{**p,'id':str(i)} for i,p in enumerate(pages)],open(f'{T}/{who}.json','w')); subprocess.run([f'{B}/{who}/zz_chart'],env={**os.environ,'P':f'{T}/{who}.json','OUT':f'{T}/{who}.tsv'},check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    return [json.loads(l.split('\t',1)[1]) for l in open(f'{T}/{who}.tsv')]
def differ(m,pages):
    jobs=[run('final',pages),run(m,pages)]; return [a!=b for a,b in zip(*jobs)]
def smaller(p):
    K=p['kids']; out=[]
    def sub(drop,up=None):
        keep=[i for i in range(len(K)) if i not in drop]; ix={o:n for n,o in enumerate(keep)}; r=[]
        for i in keep:
            q=K[i][0]
            while q in drop: q=K[q][0]
            r.append([ix.get(q,-1),K[i][1],K[i][2]])
        return {**p,'kids':r}
    for i in range(len(K)):
        d={i}; [d.add(j) for j in range(len(K)) if K[j][0] in d]
        if len(d)<len(K): out.append(sub(d))
        if len(K)>1 and len(d)>1: out.append(sub({i}))
        D=[x.strip() for x in K[i][1].split(';') if x.strip()]
        for a in range(len(D)): out.append({**p,'kids':[[q[0],'; '.join(D[:a]+D[a+1:]),q[2]] if j==i else q for j,q in enumerate(K)]})
    return out
size=lambda p:sum(len(k[1])+12 for k in p['kids'])
for m in('given','size-in','anycol'):
    made=J['pages']; d=differ(m,made); hit=[p for p,x in zip(made,d) if x]; print('MADE',m,len(hit),'of',len(made)); print('  by',dict(collections.Counter(p['id'].split('/')[-1] for p in hit)))
    todo=[p for n,p in J['seeds'] if n==m]; ok=differ(m,todo) if todo else []; print('SEEDS',m,[(p['id'],x) for p,x in zip(todo,ok)])
    todo=[p for p,x in zip(todo,ok) if x]+sorted(hit,key=size)[:3]
    for p in todo:
        start=p['id']; chain=[p]
        while True:
            s=smaller(p); s=[q for q,x in zip(s,differ(m,s)) if x] if s else []
            if not s: break
            p=min(s,key=size); chain.append(p)
        for q in chain[-8:]: print('PAGE',m,start,json.dumps([q['w'],q['h'],q['kids']]))
def lines(w): return dict(l.rstrip('\n').split('\t') for l in open(f'{T}/ctrl-{w}.tsv'))
for w in('final','image','control','kinds'): subprocess.run([f'{B}/{w}/zz_ctrl'],env={**os.environ,'OUT':f'{T}/ctrl-{w}.tsv'},check=True,stdout=subprocess.DEVNULL)
a=lines('final'); print('CTRL pages',len(a))
for w in('image','control','kinds'):
    b=lines(w); d=[k for k in a if a[k]!=b[k]]; print('CTRL',w,'other sizes',len(d),dict(collections.Counter(k.split(' ')[0] for k in d))); [print('CTRLPAGE',w,k,'| F2',a[k],'|',w,b[k]) for k in sorted(d,key=len)[:40]]
