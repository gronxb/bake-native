import subprocess,sys,os
b,seed,flex,who,pat=sys.argv[1:6]
def run(skip,**k):
    e=dict(os.environ,RV_TURN="1",RV_GEN=os.environ.get("RV_MODE","show"),RV_FLEX=flex,RV_FROM=seed,RV_ROUNDS="1",RV_SKIP=",".join(skip),**k)
    return subprocess.run([b,"--nocapture"],env=e,capture_output=True,text=True,errors="replace").stdout
import re
bad=lambda o:[l for l in o.splitlines() if re.match(rf"(test .*\.\.\. )?W {seed} \d+ {who} ",l) and pat in l]
print("whole:",[l[:500] for l in bad(run([]))] or "no such line")
if not bad(run([])): sys.exit()
skip=[]; todo=[f"{i}{k}" for i in range(30) for k in ("","g","h","c")]
while True:
    n=len(skip)
    for t in todo:
        if t not in skip and bad(run(skip+[t])): skip.append(t)
    if len(skip)==n: break
o=run(skip,RV_OPS="1"); w=bad(o)[0]; at=w[w.index("W "):].split()[2]
print("kept:",[t for t in todo if t not in skip]); print("\n".join(l for l in o.splitlines() if l.startswith("OP") )); print(w[:900])
print(run(skip,RV_STOP=at)[-6000:])
