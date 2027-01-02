import re,sys
def rd(f):
    r={}
    for l in open(f):
        m=re.match(r'CALLS (.*?): (\d+) (\{.*?\})',l)
        if m: r[m[1]]=(int(m[2]),int((re.search(r'"MeasureText": (\d+)',m[3]) or [0,0])[1]))
    return r
a,b=rd(sys.argv[1]),rd(sys.argv[2]); print(len(a),len(b),'rows; grew:',sum(b[k]>a[k] for k in a),'fewer:',sum(b[k]<a[k] for k in a))
for k in a:
    if b[k][0]>a[k][0] or b[k][1]>a[k][1] or ('grid' in k and a[k]!=b[k]): print(k,a[k],'->',b[k])
