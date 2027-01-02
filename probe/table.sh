set -eu; P=$W/mine/probe
cp -r main main0; cp -r new new0
for d in main0 new0; do sed -i 's/w as f64).abs() > 0.5/w as f64).abs() > 0.0/; s/h as f64).abs() > 0.5/h as f64).abs() > 0.0/' $d/native/rust/crates/bake-core/src/css_bridge/engine.rs; git -C $d diff --stat | tail -1; done
for d in main new main0 new0; do bash $P/build.sh $d "--profile unit-perf" rv_mine & done; wait
python3 $P/table.py "$T"
for d in main new; do for w in rv_calls rv_needed; do [ -e $T/rv_cost-$d ] || bash $P/build.sh $d "--profile unit-perf" rv_cost; RV_NOC=1 "$T/rv_cost-$d" --exact $w --nocapture 2>/dev/null | grep -oE '(CALLS|NEEDED).*' > "$L/$w-$d.txt"; done; done
python3 - <<'PY'
import os,re
L=os.environ['L']; R=[[l.rstrip('\n') for l in open(f'{L}/rv_calls-{d}.txt')] for d in ('main','new')]; n=lambda l:int(re.search(r': (\d+) \{',l).group(1)); k=lambda l:l.split(': ')[0]
assert [k(x) for x in R[0]]==[k(x) for x in R[1]]; less=same=0
for a,b in zip(*R):
    less+=n(b)<n(a); same+=n(b)==n(a)
    if n(b)>n(a): print('MORE CALLS',a,'->',b)
print('ROWS',len(R[0]),'fewer',less,'the same',same)
for a,b in zip(*R):
    if re.search(r'\| (same css, new key|height|safe area|one text|first screen|width|one colour by class):',a): print('  ',k(a),n(a),'->',n(b))
PY
for d in main new; do sed "s/^/$d /" $L/rv_needed-$d.txt; done
