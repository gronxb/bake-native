# RES=<results> python3 show.py page/step/node ... : the page up to that step, its calls and the values of the leaf
import sys
import os; B=os.path.dirname(os.path.abspath(__file__))+'/'; L=os.environ['RES']+'/'
src=open(B+'pages.txt').read().split('\npage ')
pg={s.split(' ')[1]:s for s in (x.removeprefix('page ') for x in src)}
runs={k:{} for k in ['parent-old','parent-new','head-old','head-new']}; C={k:{} for k in runs}
ids={a.split('/')[0] for a in sys.argv[1:]}
for k in runs:
    for l in open(L+k+'.tsv'):
        r=l.rstrip('\n').split('\t')
        if r[2] not in ids: continue
        if r[0]=='V': runs[k]['/'.join(r[2:5])]=' '.join(r[6:])
        if r[0]=='C': C[k][r[2]+'/'+r[3]]=r[4:6]+r[7:]
want={}
for l in open(B+'expect.tsv'):
    r=l.rstrip('\n').split('\t')
    if r[1] in ids: want['/'.join(r[1:4])]=r[4:]
for a in sys.argv[1:]:
    p,s,*n=a.split('/'); s=int(s); print('=====',a,pg[p].split('\n')[0]); st=0
    for x in pg[p].split('\n')[1:]:
        if x.startswith('commit'):
            if st>=s: break
            st+=1; print('  --'); continue
        print('  ',x)
    for k in runs: print('  calls',k,C[k].get(f'{p}/{s}'))
    print('   columns of each build: number for the host, its direction, side in the core, direction, word of the stylesheet, side of a paragraph')
    for key in sorted(want):
        q=key.split('/')
        if q[0]==p and int(q[1]) in (s-1,s) and (not n or q[2]==n[0]): print('  ',key,'chromium',want[key],'|',' | '.join(k+' '+runs[k][key] for k in runs))
