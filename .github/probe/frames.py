# frames.py <main> <new>: the boxes that lie elsewhere.
import sys,collections
def read(f):
    d,k={},None
    for l in open(f):
        l=l.rstrip('\n')
        if l.startswith('# '): k=l[2:].split(' page ')[0]; d[k]={'':('page',l.split(' page ')[1])}|{}; d[k]={'page':('',l.split(' page ')[1])}
        else: p,n,r=l.split('\t'); d[k][p]=(n,r)
    return d
a,b=map(read,sys.argv[1:]); assert a.keys()==b.keys() and a; boxes=bad=0; screens=collections.Counter()
for k in a:
    assert a[k].keys()==b[k].keys(),k
    for p in a[k]:
        boxes+=1
        if a[k][p][1]!=b[k][p][1]:
            bad+=1; screens[k]+=1
            if screens[k]<=40: print('DIFFERS',k,p,b[k][p][0],'|',a[k][p][1],'->',b[k][p][1])
print('FRAMES compared',len(a),'boxes',boxes,'different boxes',bad,'on screens',len(screens)); [print('  ',k,v) for k,v in screens.items()]
