#!/bin/zsh
# Time of a commit with and without #579. Not for main.
#   run.sh build <commit without the fix> <commit with it> <output dir>   in a clean checkout
#   run.sh control <output dir>    first: old against old, nothing else may run
#   run.sh pairs <output dir>      old against new, nothing else may run
# 40 pairs, the order changes in every pair. Median over the pairs, limit +3 % in each row, also in the transition without
# an onLayout handler. The transition with one: at most 0.1 ms more per frame at the upper end of the 95 % range (Audit).
set -euo pipefail
here=${0:A:h}
if [[ $1 == build ]]; then
  root=$(git rev-parse --show-toplevel) out=${4:A} back=$(git symbolic-ref -q --short HEAD || git rev-parse HEAD)
  [[ -z "$(git status --porcelain)" ]] || { echo "checkout is not clean"; exit 1 }
  mkdir -p $out; cp $here/{layout_bench,motion_bench}.rs $here/pairs.py $here/run.sh $out/
  cd $root; core=native/rust/crates/bake-core/tests/layout_bench.rs motion=native/rust/crates/bake-jsi/tests/motion_bench.rs
  trap 'rm -f $core $motion; git switch -q $back 2>/dev/null || git switch -q --detach $back' EXIT
  for side in before:$2 after:$3; do
    git switch -q --detach ${side#*:}; name=${side%%:*}
    cp $out/layout_bench.rs $core
    if [[ $name == after ]]; then sed 's|//AFTER ||' $out/motion_bench.rs > $motion; else cp $out/motion_bench.rs $motion; fi
    for part in bake-core:layout_bench bake-jsi:motion_bench; do
      log=$out/build-$name-${part#*:}.log
      CARGO_PROFILE_RELEASE_STRIP=false cargo test --release --locked --manifest-path native/rust/Cargo.toml -p ${part%:*} \
        --test ${part#*:} --no-run --target-dir $out/target 2>&1 | tee $log
      cp $(sed -n 's/.*Executable.*(\(.*_bench-[0-9a-f]*\)).*/\1/p' $log) $out/$name-${part#*:}
    done
    rm -f $core $motion
    echo "$name $(git rev-parse HEAD)" >> $out/commits.log
  done
elif [[ $1 == pairs ]]; then
  out=${2:A}; rm -f $out/before.txt $out/after.txt
  for i in {1..40}; do
    order=(before after); (( i % 2 )) || order=(after before)
    for side in $order; do
      for part in layout_bench motion_bench; do
        $out/$side-$part bench --exact --ignored --nocapture --test-threads 1 | grep -o 'BENCH .*' | sed "s/^BENCH/$i/" >> $out/$side.txt
      done
    done
  done
  python3 -I $here/pairs.py $out
elif [[ $1 == control ]]; then
  # The old programs against themselves: what this Mac reports when nothing changed.
  out=${2:A}; mkdir -p $out/control; cp $out/pairs.py $out/run.sh $out/control/
  for part in layout_bench motion_bench; do for side in before after; do cp $out/before-$part $out/control/$side-$part; done; done
  $out/control/run.sh pairs $out/control
fi
