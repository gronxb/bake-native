# four.sh FROM: random pages on main and the change, each as it is and with every change of the window size noticed (main0, new0).
set -eu; P=$W/mine/probe; from=$1; export RV_NOC=1
cp -r main main0; cp -r new new0
for d in main0 new0; do sed -i 's/w as f64).abs() > 0.5/w as f64).abs() > 0.0/; s/h as f64).abs() > 0.5/h as f64).abs() > 0.0/' $d/native/rust/crates/bake-core/src/css_bridge/engine.rs; git -C $d diff --stat | tail -1; done
V="main new main0 new0"; for d in $V; do bash $P/build.sh $d "--profile unit-perf" rv_mine & done; wait
one() { o="$L/o-$1-mine-$2"; export RV_MODE=file; RV_FROM=$2 RV_SEEDS=250 RV_OUT="$o" timeout 900 "$T/rv_mine-$1" --exact rv_mine > "$T/log-$1-$2" 2>&1 && return 0; echo "BLOCK $1 $2 exit $?"
  : > "$o"; for s in $(seq $2 $(($2+249))); do if RV_FROM=$s RV_SEEDS=1 RV_OUT="$T/x-$1-$2" timeout 120 "$T/rv_mine-$1" --exact rv_mine > "$T/log-$1-$2" 2>&1; then cat "$T/x-$1-$2" >> "$o"; else echo "$s|panic" >> "$o"; echo "STOPPED $1 $s: $(grep -m1 -A1 -E 'panicked|overflow' "$T/log-$1-$2" | tr '\n' ' ' | cut -c1-240)"; fi; done; }; export -f one
SECONDS=0; k=0; while [ $SECONDS -lt ${LONG:-1500} ]; do for d in $V; do echo "$d $((from+k*250))"; done | xargs -P 4 -L 1 bash -c 'one "$@"' _; k=$((k+1)); done; echo "pages: $((k*250)) in $SECONDS s from $from"
python3 $P/four.py "$L"
for r in "new main" "new0 main0"; do set -- $r; D=$T/j-$1; mkdir -p $D; for f in "$L"/o-$1-mine-*; do cp $f $D/o-head-${f#*o-$1-}; done; for f in "$L"/o-$2-mine-*; do cp $f $D/o-parent-${f#*o-$2-}; done
  timeout 500 python3 $P/judge.py "$D" "$T/rv_mine-$1" "$T/rv_mine-$2" "$1 against $2" 'mine-*' 6 > $D/out.txt 2>&1 || true; head -c 45000 $D/out.txt; done
