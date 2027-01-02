# Inside gdb, when the stack has run out: each physical frame of one level of the chain and its size in bytes.
import gdb,re,collections
gdb.execute('set pagination off'); gdb.execute('set backtrace limit 400'); gdb.execute('run')
f=gdb.newest_frame(); L=[]
while f is not None and len(L)<300:
    L.append((re.sub(r'::h[0-9a-f]{16}$','',f.name() or '?'),int(f.read_register('rsp')))); f=f.older()
size=[(L[i][0],L[i+1][1]-L[i][1]) for i in range(len(L)-1)]
count=collections.Counter(size); seen=max(count.values()) if count else 0
level=[(n,s,c) for (n,s),c in count.items() if c>seen*.6]
# The period: frames between two returns of the largest frame.
big=max(level,key=lambda x:x[1]); at=[i for i,x in enumerate(size) if x==big[:2]]; a,b=at[5],at[6]
print('FRAMES level of',b-a,'frames',sum(s for _,s in size[a:b]),'bytes')
for n,s in size[a:b]: print('FRAME',s,n[:150])
