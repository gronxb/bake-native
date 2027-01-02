# deep.py <binary> <name>: the deepest chain of each kind in 512 and 1024 KiB.
import os,subprocess,sys
e,v=sys.argv[1:]
for kind in ('grid','grid-fr','block','flex','placed'):
    for stack in (512<<10,1<<20):
        ok=lambda d:f'LAID OUT {kind} {d}\n' in subprocess.run([e,'--nocapture'],env={**os.environ,'KIND':kind,'DEPTH':str(d),'STACK':str(stack)},capture_output=True,text=True).stdout
        lo,hi=1,1000; assert ok(1)
        while hi-lo>1:
            m=(lo+hi)//2; lo,hi=(m,hi) if ok(m) else (lo,m)
        print('DEEP',v,kind,stack>>10,lo,flush=True)
