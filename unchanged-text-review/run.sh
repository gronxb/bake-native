#!/usr/bin/env bash
# run.sh <clone of the repository> <empty work folder>
# Builds the probes on the parent and the head, runs them, and then runs the mutants.
# Needs: git, cargo, perl, a clone that has both commits. The work folder can take several GB.
set -u
main() {
HERE=$(cd "$(dirname "$0")" && pwd); REPO=$(cd "$1" && pwd) || exit 9; mkdir -p "$2"; V=$(cd "$2" && pwd) || exit 9
[ -z "$(ls -A "$V")" ] || { echo "the work folder is not empty"; exit 9; }
HEAD_SHA=6c4d84305974268f0d698d1b172196574eaf05af PARENT_SHA=15df7cce487ff15ee08ca61f08183115d3dfc04e
L=$V/logs K=native/rust/crates; mkdir -p "$L" "$V/tmp"
export CARGO_INCREMENTAL=0 CARGO_PROFILE_DEV_DEBUG=0 CARGO_PROFILE_TEST_DEBUG=0 CARGO_TERM_COLOR=never
CT="cargo test --manifest-path native/rust/Cargo.toml --profile unit-perf -p bake-core --features url-ffi"
folder() { export CARGO_TARGET_DIR=$1 CARGO_BUILD_BUILD_DIR=$1; }
ran() { grep -hE '^test result' "$L/$1.log" | awk '{p+=$4;f+=$6} END{printf "%d passed, %d failed in %d files", p, f, NR}'; }
fails() { grep -hE '^test .*FAILED' "$L/$1.log" | awk '{print $2}' | sort -u | tr '\n' ' '; }
side() { [ "$1" = head ] && echo $HEAD_SHA || echo $PARENT_SHA; }
for s in head par; do mkdir "$V/$s"; git -C "$REPO" archive "$(side $s)" | tar xf - -C "$V/$s"; done
cp "$V/head/$K/bake-core/tests/text_sent_once.rs" "$V/par/$K/bake-core/tests/"
for s in head par; do
  cp "$HERE"/probes/*.rs "$V/$s/$K/bake-core/tests/"; cd "$V/$s"; folder "$V/t-$s"
  $CT --no-run --test rv_text --test rv_cost > "$L/build-$s.log" 2>&1 || { echo "build $s failed"; grep -A9 '^error' "$L/build-$s.log" | head -60; exit 1; }
  $CT --test rv_text rv_fixed -- --nocapture > "$L/fixed-$s.txt" 2>&1; echo "fixed $s exit $?"; grep 'FIXED-TOTAL' "$L/fixed-$s.txt"
  $CT --test rv_cost rv_calls -- --nocapture > "$L/calls-$s.txt" 2>&1; echo "calls $s exit $?"
  $CT --no-fail-fast --test text_sent_once > "$L/new-$s.log" 2>&1; echo "new tests $s: $(ran new-$s) $(fails new-$s)"
done
for k in 1 2 3; do for s in par head; do cd "$V/$s"; folder "$V/t-$s"; $CT --test rv_cost rv_time -- --nocapture --test-threads 1 > "$L/time-$s-$k.txt" 2>&1; echo "time $s $k exit $?"; done; done
# Small processes, as a document of a test is not freed in full. BATCHES x 300 seeds on each side.
for k in $(seq 0 $(( ${BATCHES:-20} - 1 ))); do for s in head par; do cd "$V/$s"; folder "$V/t-$s"
  RV_FROM=$((k*300)) RV_SEEDS=300 RV_SECS=600 RV_OUT="$L/seeds-$s-$k" $CT --test rv_text rv_random -- --nocapture 2>/dev/null | grep -o 'RANDOM from.*' | tee -a "$L/random-$s.txt"; done
  paste -d '|' "$L/seeds-head-$k" "$L/seeds-par-$k" >> "$L/pairs.txt"; done
# Each line: seed, then for each commit wrong-bits:texts-sent:texts-shown:hash-of-the-new-page. Bit 1 of wrong-bits: the text.
bad=$(awk -F'|' '{n=split($1,a," ");split($2,b," ");for(i=2;i<=n;i++){split(a[i],x,":");split(b[i],y,":");if(x[1]%2==1&&y[1]%2==0){print a[1];break}}}' "$L/pairs.txt")
echo "seeds with a text right at the parent and wrong at the head: $(echo "$bad" | grep -c .)"; echo "$bad" | head -12
awk -F'|' '{n=split($1,a," ");split($2,b," ");for(i=2;i<=n;i++){split(a[i],x,":");split(b[i],y,":");if(x[4]!=y[4])d++}} END{print "new pages that differ between parent and head (0 wanted): " d+0}' "$L/pairs.txt"
list=$(echo "$bad" | head -12 | paste -sd , -)
[ -n "$list" ] && for s in head par; do cd "$V/$s"; folder "$V/t-$s"; RV_LIST=$list $CT --test rv_text rv_random -- --nocapture > "$L/list-$s.txt" 2>&1; done
# Mutants, in the copy of the head.
cd "$V/head"; folder "$V/t-head"; mv $K/bake-core/tests/rv_*.rs "$V/tmp/"; : > "$L/survivors"
mutant() { f=$K/$2; cp $f "$V/tmp/keep.rs"; perl -0pi -e "$3" $f; cmp -s $f "$V/tmp/keep.rs" && { echo "MUTANT $1 did not apply"; return; }
  log=$4$1; if [ "$4" = full- ]; then $CT --no-fail-fast > "$L/$log.log" 2>&1; else $CT --no-fail-fast --test text_sent_once > "$L/$log.log" 2>&1; fi; r=$?
  if grep -qE '^error(\[|: could not compile)' "$L/$log.log"; then v="NOT COMPILED"; elif [ $r = 0 ]; then v=SURVIVED; [ -z "$4" ] && echo "$1" >> "$L/survivors"; else v=noticed; fi
  echo "MUTANT $log $v: $(ran "$log") $(fails "$log")"; cp "$V/tmp/keep.rs" $f; }
while IFS= read -r line; do rest=${line#*|}; mutant "${line%%|*}" "${rest%%|*}" "${rest#*|}" ""; done < "$HERE/mutants.txt"
$CT --no-fail-fast > "$L/full-baseline.log" 2>&1; echo "all tests without a mutant: $(ran full-baseline) $(fails full-baseline)"
for m in $(cat "$L/survivors"); do line=$(grep "^$m|" "$HERE/mutants.txt"); rest=${line#*|}; mutant "$m" "${rest%%|*}" "${rest#*|}" full-; done
echo DONE
}
main "$@" </dev/null
