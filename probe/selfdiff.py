import sys,re,collections
def rd(f):
    c=collections.Counter(); total=0
    for l in open(f):
        m=re.match(r' *([0-9,]+) \([ 0-9.]+%\)  (.*)',l)
        if not m: continue
        n=int(m[1].replace(',','')); name=re.sub(r' \[[^]]*\]\s*$','',m[2]).strip()
        if 'PROGRAM TOTALS' in name: total=n; continue
        name=re.sub(r'^(parent|head|inl|cold)/','',name); c[name]+=n
    return total,c
(tp,p),(th,h)=rd(sys.argv[1]),rd(sys.argv[2]); n=int(sys.argv[3])
print('total',tp,th,th-tp,'listed',sum(p.values()),sum(h.values()),'not listed',(th-sum(h.values()))-(tp-sum(p.values())))
d=sorted(((h[k]-p[k],k) for k in p.keys()|h.keys() if h[k]!=p[k]),key=lambda x:-abs(x[0])); s=0
for v,k in d[:60]: s+=v; print('%+10d %+8.1f  %s'%(v,v/n,k[:170]))
print('the other',len(d)-60,'lines',sum(v for v,_ in d[60:]),'sum',sum(v for v,_ in d))
