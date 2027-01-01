#!/bin/bash
# The wrong changes, in two copies at the same time. What the near tests do not see runs against every test of both crates and my probes.
R=${1:?} F=$1/files L=$1/logs; cd $R || exit 9; K=native/rust/crates CT="cargo test --manifest-path native/rust/Cargo.toml --profile unit-perf"
export CARGO_INCREMENTAL=0 CARGO_PROFILE_DEV_DEBUG=0 CARGO_PROFILE_TEST_DEBUG=0 CARGO_TERM_COLOR=never NO_COLOR=1
say() { echo "$(date +%T) $*" | tee -a $L/summary.txt; }
ran() { grep -hE '^test result' $L/$1.log 2>/dev/null | awk '{p+=$4;f+=$6;i+=$8} END{printf "%d passed, %d failed in %d files",p,f,NR}'; }
NEAR="--lib --test clip_absolute_text --test clip_scroll_offset --test computed_overflow --test scroll_limit --test rtl_scroll_box --test scroll_range --test held_scroll"
one() { side=$1 kind=$2 line=$3; n=${line%%|*}; rest=${line#*|}; f=$K/${rest%%|*}; left=$((DEADLINE-$(date +%s))); [ $left -lt 240 ] && { say "MUTANT $n $kind NOT RUN, no time"; return; }
  cd $R/$side; git checkout -q -- .; perl -0pi -e "${rest#*|}" $f; git diff --quiet && { say "MUTANT $n did not apply"; return; }
  t="$NEAR"; [ $kind = full ] && t=; CARGO_TARGET_DIR=$R/t-$side timeout $((left-120)) $CT -p bake-css -p bake-core --features bake-core/url-ffi --no-fail-fast $t > $L/$kind-$n.log 2>&1 < /dev/null; r=$?
  if grep -qE '^error(\[|: could not compile)' $L/$kind-$n.log; then v="NOT COMPILED"; elif [ $r = 0 ]; then v=SURVIVED; [ $kind = near ] && echo "$n" >> $L/survivors-$side; elif [ $r = 124 ]; then v="not finished"; else v=noticed; fi
  say "MUTANT $n $kind $v: $(ran $kind-$n) $(grep -hE '^test .*FAILED' $L/$kind-$n.log | awk '{print $2}' | sort -u | tr '\n' ' ' | cut -c1-700)"
  if [ $kind = full ]; then cp $F/probes/rv_own.rs $F/probes/rv_uses.rs $K/bake-core/tests/; for p in rv_own rv_uses; do CARGO_TARGET_DIR=$R/t-$side RV_FROM=1 RV_SEEDS=16000 RV_OUT=$R/$p-$n.txt timeout 600 $CT -p bake-core --features url-ffi --test $p > $L/$p-$n.log 2>&1 < /dev/null; r=$?; say "  $p with $n: exit $r, lines that differ from the head $(diff $L/${p#rv_}-head.txt $R/$p-$n.txt | grep -c '^>')"; done; rm "${R:?}/${side:?}/${K:?}"/bake-core/tests/rv_*.rs; fi; git checkout -q -- .; }
lane() { while IFS= read -r line; do one $1 near "$line"; done; }
( cd head2; CARGO_TARGET_DIR=$R/t-head2 $CT -p bake-css -p bake-core --features bake-core/url-ffi --no-fail-fast $NEAR > $L/near-none.log 2>&1 < /dev/null; say "NEAR without a change exit $?: $(ran near-none)" )
awk 'NR%2==1' $F/mutants.txt > $R/odd; awk 'NR%2==0' $F/mutants.txt > $R/even
export CARGO_BUILD_JOBS=2; lane kind < $R/odd & lane head2 < $R/even & wait; unset CARGO_BUILD_JOBS
for n in $(cat $L/survivors-* 2>/dev/null); do one kind full "$(grep "^$n|" $F/mutants.txt)"; done; say end
