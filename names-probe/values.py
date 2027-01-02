import json,sys
n=d=o=t=0
for x,y in zip(open(sys.argv[1]),open(sys.argv[2]),strict=True):
    X,Y=json.loads(x),json.loads(y); n+=1
    for v in X:
        if not isinstance(X[v],list):
            d+=X[v]!=Y[v]; continue
        for q,r in zip(X[v],Y[v],strict=True):
            t+=1; d+=q['v']!=r['v']; o+=q!=r and q['v']==r['v']
            assert q['c'][0]==r['c'][0], 'number of calls'
print(f'{n} pages, {t} states: final values differ in {d}, only the order of calls in {o}')
