import subprocess as S
exec(open('run.py').read().split('P=Thread')[0].split('def n(')[0]); src=open('run.py').read(); exec(src[src.index('main='):src.index('sweep=')])
best={}
for r in range(9):
    for c in main:
        for v in (['parent','new'] if r%2 else ['new','parent']):
            t=float(S.check_output(['bin/'+v,'time',c],text=True)); best[c,v]=min(best.get((c,v),1e18),t)
for c in main: print(f'T {c:22} {best[c,"parent"]:12.1f} {best[c,"new"]:12.1f} ns {100*(best[c,"new"]/best[c,"parent"]-1):+6.1f}%')
