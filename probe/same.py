# same.py <dir a> <dir b>: same file names and same contents once the changing hashes of a build are taken out
import os,re,sys
def read(d):
    f={}
    for r,_,n in os.walk(d):
        for x in n: p=os.path.join(r,x);f[os.path.relpath(p,d)]=open(p,'rb').read()
    hs=set(m.group(1) for p in f for m in [re.search(r'-([\w-]{8})\.(?:js|css|mjs|woff2?|png|svg|jpg|webp|mp4)$',p)] if m)
    def sub(b):
        for h in hs: b=b.replace(h.encode(),b'HASHHASH')
        return b
    o={}
    for p,b in f.items(): o.setdefault(sub(p.encode()).decode(),[]).append(sub(b))
    return {k:sorted(v) for k,v in o.items()},len(f)
a,na=read(sys.argv[1]);b,nb=read(sys.argv[2])
d=[k for k in a if k in b and a[k]!=b[k]]
print('files',na,nb,'only one side',sorted(set(a)^set(b))[:10],'html',sum(k.endswith('.html') for k in a),'contents differ',len(d),d[:12])
for k in d[:3]:
    for x,y in zip(a[k],b[k]):
        if x!=y:
            i=next((i for i,(s,t) in enumerate(zip(x,y)) if s!=t),min(len(x),len(y)));print(k,i,x[max(0,i-60):i+60],y[max(0,i-60):i+60]);break
print('left address in output',[k for k in b if any(b'127.0.0.1:4173' in v or b'localhost:4173' in v for v in b[k])][:5])
