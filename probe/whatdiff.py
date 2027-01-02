import json,sys
N='/Volumes/SSD_2TB/.tmp/bakery-mini-20261230/new/a53250019315/'
def walk(a,b,p,out):
    if type(a)!=type(b): out.append((p,a,b)); return
    if isinstance(a,dict):
        for k in sorted(set(a)|set(b)): walk(a.get(k),b.get(k),p+'.'+k,out)
    elif isinstance(a,list):
        if len(a)!=len(b): out.append((p+'#len',len(a),len(b)))
        for i,(x,y) in enumerate(zip(a,b)): walk(x,y,f'{p}[{i}]',out)
    elif a!=b: out.append((p,a,b))
k=sys.argv[1]
H=[json.loads(l) for l in open(N+k+'-diff-head.jsonl')]; P=[json.loads(l) for l in open(N+k+'-diff-parent.jsonl')]
print(len(H),len(P),list(H[0]),list(H[0]['page']))
pp={x['seed']:x for x in P}
for h in H:
    o=[]; walk(h,pp[h['seed']],'',o)
    print('==',h['seed'],len(o))
    for q,a,b in o[:6]: print('   ',q,'| H',str(a)[:150],'| P',str(b)[:150])
