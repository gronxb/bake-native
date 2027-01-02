set -eu; P=$W/mine/probe; sudo apt-get update > /dev/null 2>&1; sudo apt-get install -y --no-install-recommends valgrind > /dev/null 2>&1; valgrind --version
for d in main old new; do bash $P/build.sh $d --release rv_range rv_instr & done; wait
for d in main old new; do for t in rv_range rv_instr; do test -x "$T/$t-$d"; echo "$d $t $(RV_KIND=build "$T/$t-$d" --exact $t --nocapture | grep -o 'DEBUG.*')"; done; done
ir() { RV_KIND=$3 RV_N=$4 valgrind --main-stacksize=67108864 --tool=callgrind --callgrind-out-file=/dev/null "$T/$2-$1" --exact $2 --test-threads 1 --nocapture > "$T/o-$1-$3-$4" 2>&1; echo "$(grep -oE 'refs: *[0-9,]+' "$T/o-$1-$3-$4" | tr -dc 0-9) $(sed -n 's/.*CALLS \([0-9]*\) names \([0-9]*\).*/\1 \2/p' "$T/o-$1-$3-$4")"; }
row() { set -- $1 $2 $3 $4 $5; a=($(ir $1 $2 $3 $4)); b=($(ir $1 $2 $3 $5)); k=$(($5-$4)); echo "INSTR $3 $1 $(( (b[0]-a[0])/k )) $(( (${b[1]:-0}-${a[1]:-0}) ))/$k $(( (${b[2]:-0}-${a[2]:-0}) ))/$k"; }; export -f ir row
{ for d in main old new; do for k in text label; do for r in 10 100 1000; do echo "$d rv_range rangeid-$r-0-$k 50 150"; done; for r in 10 1000; do echo "$d rv_range hundredid-$r-0-$k 10 30"; done; done; echo "$d rv_range range-10-0-text 50 150"
done; } | timeout 3000 xargs -P 4 -L 1 bash -c 'row "$@"' _ | sort | tee "$L/instr.txt"
python3 - <<'PY'
import os
d={}
for l in open(os.environ['L']+'/instr.txt'):
    _,k,c,n,calls,names=l.split(); d.setdefault(k,{})[c]=(int(n),calls,names)
for k,v in sorted(d.items()):
    m,o,n=v['main'],v['old'],v['new']
    print(f"COST {k:24} main {m[0]:>10} old {o[0]:>10} {100*(o[0]/m[0]-1):+9.2f}% new {n[0]:>10} {100*(n[0]/m[0]-1):+7.2f}%  calls {m[1]} {o[1]} {n[1]} names {m[2]} {o[2]} {n[2]}")
PY
