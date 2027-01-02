# Inside gdb, when the stack has run out: each physical frame of one level of the chain and its size in bytes.
import gdb,re
gdb.execute('set pagination off'); gdb.execute('set backtrace limit 2000'); gdb.execute('run')
f=gdb.newest_frame(); L=[]
while f is not None and len(L)<400:
    L.append((re.sub(r'::h[0-9a-f]{16}$','',f.name() or '?'),int(f.read_register('rsp')))); f=f.older()
size=[(L[i][0],L[i+1][1]-L[i][1]) for i in range(len(L)-1)]
for n,s in size[:14]: print('BACK',s,n[:110])
W=size[40:200]; p=next((p for p in range(1,40) if all(W[i]==W[i+p] for i in range(len(W)-p))),0) if len(W)>100 else 0
print('FRAMES one level is',p,'frames',sum(s for _,s in W[:p]),'bytes, of',len(size),'frames read')
for n,s in W[:p]: print('FRAME',s,n[:150])
if p<2: print('FRAMES unusable')
