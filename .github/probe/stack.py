# stack.py <name> <binary>: the deepest chain that each stack holds, by halving.
import os,subprocess,sys
name,exe=sys.argv[1:]
def holds(kind,depth,stack):
    p=subprocess.run([exe,'--nocapture'],env={**os.environ,'KIND':kind,'DEPTH':str(depth),'STACK':str(stack)},capture_output=True,text=True); return f'LAID OUT {kind} {depth}\n' in p.stdout
for kind in ('block-own','block','flex','grid','grid-fr','grid-fixed','ratio','placed'):
    for stack in (512<<10,1<<20):
        lo,hi=1,2
        assert holds(kind,1,stack),(kind,stack)
        while hi<6000 and holds(kind,hi,stack): lo,hi=hi,hi*2
        while hi-lo>1:
            m=(lo+hi)//2
            if holds(kind,m,stack): lo=m
            else: hi=m
        print('STACK',name,kind,stack>>10,'KiB deepest',lo,flush=True)
