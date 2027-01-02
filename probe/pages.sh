set -eu; P=$W/mine/probe; from=$1
for d in main new old; do bash $P/build.sh $d "--profile unit-perf" rv_mine & done; wait
one() { o="$L/o-$1-$3-$2"; export RV_MODE=file; RV_FROM=$2 RV_SEEDS=250 RV_OUT="$o" timeout 900 "$T/rv_mine-$1" --exact rv_mine > "$T/log-$1-$2" 2>&1 && return 0; echo "BLOCK $1 $2 exit $?"
  : > "$o"; for s in $(seq $2 $(($2+249))); do if RV_FROM=$s RV_SEEDS=1 RV_OUT="$T/x-$1-$2" timeout 120 "$T/rv_mine-$1" --exact rv_mine > "$T/log-$1-$2" 2>&1; then cat "$T/x-$1-$2" >> "$o"; else echo "$s|panic" >> "$o"; echo "STOPPED $1 $s: $(grep -m1 -A1 -E 'panicked|overflow' "$T/log-$1-$2" | tr '\n' ' ' | cut -c1-240)"; fi; done; }; export -f one
SECONDS=0; k=0; while [ $SECONDS -lt ${LONG:-900} ]; do for j in 0 1 2 3; do for d in new main; do echo "$d $((from+(k*4+j)*250)) mine"; done; done | xargs -P 4 -L 1 bash -c 'one "$@"' _; k=$((k+1)); done; echo "pages: $k thousand in $SECONDS s from $from"
# judge.py takes the files of "head" and "parent"
cd "$L"; for f in o-new-*; do mv $f o-head-${f#o-new-}; done; for f in o-main-*; do mv $f o-parent-${f#o-main-}; done
timeout 600 python3 $P/judge.py "$L" "$T/rv_mine-new" "$T/rv_mine-main" "new against main" 'mine-*' 8 | head -c 60000
