set -eu; P=$W/mine/probe; sudo apt-get update > /dev/null 2>&1; sudo apt-get install -y --no-install-recommends valgrind > /dev/null 2>&1; valgrind --version
for d in head parent; do bash $P/build.sh $d --release rv_instr & done; wait; for d in head parent; do RV_KIND=build "$T/rv_instr-$d" --exact rv_instr --nocapture | grep -o 'DEBUG.*'; done; ! cmp -s "$T/rv_instr-head" "$T/rv_instr-parent"
ir() { RV_KIND=$2 RV_N=$3 valgrind --main-stacksize=67108864 --tool=callgrind --callgrind-out-file=/dev/null "$T/rv_instr-$1" --exact rv_instr --test-threads 1 2>&1 | grep -oE 'refs: *[0-9,]+' | tr -dc 0-9; }
row() { a=$(ir $1 $2 $3); b=$(ir $1 $2 $4); echo "INSTR $2 $1 $(( (b-a)/($4-$3) ))"; }; export -f ir row
{ for k in plain class line part boxclass upper hiddenpart; do for d in parent head; do echo "$d $k 300 900"; done; done; for k in height sheet; do for d in parent head; do echo "$d $k 10 30"; done; done; for k in frame waitframe idleframe; do for d in parent head; do echo "$d $k 200 600"; done; done; for k in firstplain1000 firstline300; do for d in parent head; do echo "$d $k 4 12"; done; done; for d in parent head; do echo "$d fixed 2000 10000"; done; } | timeout 2400 xargs -P 4 -L 1 bash -c 'row "$@"' _ | sort | tee "$L/instr.txt"
python3 - <<'PY'
import os
d={}
for l in open(os.environ['L']+'/instr.txt'):
    _,k,c,n=l.split(); d.setdefault(k,{})[c]=int(n)
for k,v in sorted(d.items()): print(f"COST {k}: parent {v['parent']}, head {v['head']}, {100*(v['head']/v['parent']-1):+.2f}%")
PY
