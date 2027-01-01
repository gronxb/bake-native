import subprocess as S, sys, re, os
from concurrent.futures import ThreadPoolExecutor
B={k:f'bin/{k}' for k in ['parent','never','always','new']}
def n(out,t): return int(re.search(t,out).group(1))
def ins(v,c,reps):
    def one(r):
        o=S.run(['valgrind','--tool=none' if 0 else '--tool=callgrind','--callgrind-out-file=/dev/null',B[v],c,str(r)],capture_output=True,text=True)
        assert o.returncode==0,o.stderr
        return n(o.stderr,r'Collected : (\d+)')
    return (one(reps+1)-one(1))/reps
main=[f'{a}-{k}' for a in('text','inline') for k in('word-4-100','en-30-300','feeds-2000-300','en-300-100','ar-300-100','en-800-300','ar-800-300','ko-800-300','en-20000-300','ar-20000-300','ko-20000-300','en-20000-100')]+['fit-ko-15-100','fit-ko-60-400','fit-ar-60-100','fit-en-60-100']
sweep=[f'{a}-{k}-{n}-{w}' for a in('text','inline') for k in('en','ar','ko') for w,n in((100,1600),(100,2400),(100,3200),(300,3200),(300,4800),(300,6400),(300,9600))]
def reps(c):
    n=int(c.split('-')[2]); return 200 if n<100 else 10 if n<1000 else 2
P=ThreadPoolExecutor(4)
def table(cases,vs,f):
    R={(c,v):P.submit(f,v,c) for c in cases for v in vs}
    for c in cases:
        x=[R[c,v].result() for v in vs]
        yield c,x
print('## instructions per pass: parent new %')
for c,x in table(main,['parent','new'],lambda v,c:ins(v,c,reps(c))): print(f'I {c:22} {x[0]:12.0f} {x[1]:12.0f} {100*(x[1]/x[0]-1):+6.1f}%',flush=True)
print('## sweep: parent never always new')
for c,x in table(sweep,['parent','never','always','new'],lambda v,c:ins(v,c,2)): print(f'S {c:22} '+' '.join(f'{i:10.0f}' for i in x)+f' always/never {100*(x[2]/x[1]-1):+6.1f}% new/parent {100*(x[3]/x[0]-1):+6.1f}%',flush=True)
print('## questions and letters')
ask=lambda v,c:S.check_output([B[v],'ask',c],text=True).strip()
for c,x in table([c for c in main if c[0]!='f'],['parent','new'],ask): print(f'Q {c:22} {x[0]:>20} {x[1]:>20}')
