import sys,collections
def load(f):
    d={}
    for l in open(f,errors='replace'):
        if l.startswith('ASK '):
            k,v=l[4:].rstrip('\n').rsplit(' | ',1); d[k]=v=='true'
    return d
h,p=map(load,sys.argv[1:3]); assert h and h.keys()==p.keys(),(len(h),len(p))
c=collections.Counter(); bad=[]
for k,v in h.items():
    t=(k.split(' ',1)[0],('right' if p[k] else 'wrong')+' -> '+('right' if v else 'wrong')); c[t]+=1
    if p[k] and not v: bad.append(k)
for t,n in sorted(c.items()): print('ASKED',*t,n)
print('ASKED RIGHT->WRONG',len(bad)); [print('  ',b) for b in bad[:60]]
