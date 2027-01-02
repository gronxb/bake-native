# kinds.sh FROM: random pages on main and the change, with the calls of each step by kind. Groups the steps with more calls than main.
set -eu; P=$W/mine/probe; from=$1; export RV_NOC=1 RV_KINDS=1; main=$2; V="$main new"; for d in $V; do bash $P/build.sh $d "--profile unit-perf" rv_mine & done; wait
one() { o="$L/o-$1-mine-$2"; export RV_MODE=file; RV_FROM=$2 RV_SEEDS=250 RV_OUT="$o" timeout 900 "$T/rv_mine-$1" --exact rv_mine > "$T/log-$1-$2" 2>&1 && return 0; echo "BLOCK $1 $2 exit $?"
  : > "$o"; : > "$o.kinds"; for s in $(seq $2 $(($2+249))); do if RV_FROM=$s RV_SEEDS=1 RV_OUT="$T/x-$1-$2" timeout 120 "$T/rv_mine-$1" --exact rv_mine > "$T/log-$1-$2" 2>&1; then cat "$T/x-$1-$2" >> "$o"; cat "$T/x-$1-$2.kinds" >> "$o.kinds"; else echo "$s|panic" >> "$o"; echo "STOPPED $1 $s: $(grep -m1 -A1 -E 'panicked|overflow' "$T/log-$1-$2" | tr '\n' ' ' | cut -c1-240)"; fi; done; }; export -f one
SECONDS=0; k=0; while [ $SECONDS -lt ${LONG:-1500} ]; do for j in 0 1; do for d in $V; do echo "$d $((from+(k*2+j)*250))"; done; done | xargs -P 4 -L 1 bash -c 'one "$@"' _; k=$((k+1)); done; echo "pages: $((k*500)) in $SECONDS s from $from"
cd "$L"; for f in o-new-mine-*.kinds; do mv $f k-head-${f#o-new-}; done; for f in o-$main-mine-*.kinds; do mv $f k-parent-${f#o-$main-}; done
for f in o-new-*; do mv $f o-head-${f#o-new-}; done; for f in o-$main-*; do mv $f o-parent-${f#o-$main-}; done
unset RV_KINDS; timeout 1200 python3 $P/kinds.py "$L" "$T/rv_mine-new" "$T/rv_mine-$main" "new against $main" 'mine-*' 2 > $T/kinds.txt 2>&1 || true; head -c 300000 $T/kinds.txt
