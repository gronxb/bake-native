set -euo pipefail; P=$W/mine/probe; sudo apt-get update > /dev/null 2>&1; sudo apt-get install -y --no-install-recommends valgrind > /dev/null 2>&1; export CARGO_PROFILE_RELEASE_STRIP=debuginfo
DS="main new a b"
for d in $DS; do bash $P/build.sh $d --release rv_range & done; wait; for d in $DS; do test -x "$T/rv_range-$d" || { echo "NOT BUILT $d"; exit 1; }; done
ir() { o="$T/o-$1-$2-$3"; RV_KIND=$2 RV_N=$3 valgrind --main-stacksize=67108864 --tool=callgrind --callgrind-out-file="$T/cg-$1-$2-$3" "$T/rv_range-$1" --exact rv_range --test-threads 1 --nocapture > "$o" 2>&1; e=$?; n=$(grep -oE 'refs: *[0-9,]+' "$o" | tr -dc 0-9); if [ $e != 0 ] || [ -z "$n" ] || [ "$n" = 0 ]; then { echo "NO COUNT $1 $2 $3 exit $e"; head -c 6000 "$o"; } >&2; return 1; fi; echo "$n"; }
row() { a=$(ir $1 $2 $3) || exit 255; b=$(ir $1 $2 $4) || exit 255; k=$(($4-$3)); [ "$b" -gt "$a" ] || { echo "NO WORK $1 $2: $a $b" >&2; exit 255; }; echo "INSTR $2 $1 $(( (b-a)/k ))"; }; export -f ir row
echo "== one row first"; (row main press-1000-10-text 50 150)
{ for d in $DS; do for r in 10 100 1000; do for k in text label; do echo "$d press-$r-10-$k 50 150"; echo "$d range-$r-0-$k 50 150"; echo "$d rangeid-$r-0-$k 50 150"; done; echo "$d parent-$r-0-text 1000 11000"; done; done; } | timeout 3000 xargs -P 4 -L 1 bash -c 'row "$@"' _ | sort | tee "$L/instr.txt"
python3 - <<'PY'
import os
d={}
for l in open(os.environ['L']+'/instr.txt'):
    _,k,c,n=l.split(); d.setdefault(k,{})[c]=int(n)
for k,v in sorted(d.items()): print(f"COST {k:22} "+"  ".join(f"{c} {v[c]} {100*(v[c]/v['main']-1):+.2f}%" for c in ("main","new","a","b")))
PY
for d in $DS; do echo "== functions $d, 1,000 rows, press, 150 commits"; callgrind_annotate --threshold=99 "$T/cg-$d-press-1000-10-text-150" | grep -E "^ *[0-9,]+ \(" | head -28 | cut -c1-230; done
