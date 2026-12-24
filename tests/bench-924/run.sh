#!/bin/zsh
# Time per frame of a transition with onLayout handlers that commit nothing, before and after #924. Not for main.
#   run.sh build <main> <commit with the rule> <output dir>   in a clean checkout
#   run.sh control <output dir>    first: old against old, nothing else may run
#   run.sh pairs <output dir>      old against new, nothing else may run
# 40 pairs, the order changes in every pair. Limit, set before the run: at most 0.1 ms more per frame at the upper end
# of the 95 % range, in each row (1, 10 and 100 observed boxes that all move).
set -euo pipefail
here=${0:A:h}
if [[ $1 == build ]]; then
  root=$(git rev-parse --show-toplevel) out=${4:A}
  [[ -z "$(git status --porcelain)" ]] || { echo "checkout is not clean"; exit 1 }
  mkdir -p $out; cp $here/{shared_bench.rs,pairs.py,run.sh} $out/
  cd $root; tests=native/rust/crates/bake-jsi/tests
  # Only the JavaScript differs, so one Rust commit builds both sides.
  trap 'rm -f $tests/shared_bench.rs $tests/shared.js' EXIT
  cp $out/shared_bench.rs $tests/
  for side in before:$2 after:$3; do
    name=${side%%:*} at=${side#*:}
    for file in layout-event.js signal/layout-events.js; do git show $at:packages/core/src/$file; done \
      | sed -E '/^import /d; s/^export (async )?(function|const) /\1\2 /' > $tests/shared.js
    log=$out/build-$name.log
    CARGO_PROFILE_RELEASE_STRIP=false cargo test --release --locked --manifest-path native/rust/Cargo.toml -p bake-jsi \
      --test shared_bench --no-run --target-dir $out/target 2>&1 | tee $log
    cp $(sed -n 's/.*Executable.*(\(.*_bench-[0-9a-f]*\)).*/\1/p' $log) $out/$name
    cp $tests/shared.js $out/$name.js; echo "$name $(git rev-parse $at)" >> $out/commits.log
  done
elif [[ $1 == pairs ]]; then
  out=${2:A}; rm -f $out/before.txt $out/after.txt
  for i in {1..40}; do
    order=(before after); (( i % 2 )) || order=(after before)
    for side in $order; do
      $out/$side bench --exact --ignored --nocapture --test-threads 1 | grep -o 'BENCH .*' | sed "s/^BENCH/$i/" >> $out/$side.txt
    done
  done
  python3 -I $here/pairs.py $out
elif [[ $1 == control ]]; then
  out=${2:A}; mkdir -p $out/control; cp $out/{pairs.py,run.sh} $out/control/
  for side in before after; do cp $out/before $out/control/$side; done
  $out/control/run.sh pairs $out/control
fi
