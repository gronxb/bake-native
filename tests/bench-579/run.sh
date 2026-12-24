#!/bin/zsh
# Time of a commit with and without #579. Not for main.
#   run.sh build <commit without the fix> <commit with it> <output dir>   in a clean checkout
#   run.sh pairs <output dir>                                             nothing else may run
# 40 pairs, the order changes in every pair. Median over the pairs, limit +3 % in each row.
set -eu
here=${0:A:h}
if [[ $1 == build ]]; then
  root=$(git rev-parse --show-toplevel) out=${4:A} back=$(git symbolic-ref -q --short HEAD || git rev-parse HEAD)
  [[ -z "$(git status --porcelain)" ]] || { echo "checkout is not clean"; exit 1 }
  mkdir -p $out; cp $here/layout_bench.rs $here/pairs.py $here/run.sh $out/
  cd $root; bench=native/rust/crates/bake-core/tests/layout_bench.rs
  trap 'rm -f $bench; git switch -q $back 2>/dev/null || git switch -q --detach $back' EXIT
  for side in before:$2 after:$3; do
    git switch -q --detach ${side#*:}; cp $out/layout_bench.rs $bench
    CARGO_PROFILE_RELEASE_STRIP=false cargo test --release --locked --manifest-path native/rust/Cargo.toml -p bake-core \
      --test layout_bench --no-run --target-dir $out/target 2>&1 | tee $out/build-${side%%:*}.log
    exe=$(sed -n 's/.*Executable.*(\(.*layout_bench-[0-9a-f]*\)).*/\1/p' $out/build-${side%%:*}.log)
    cp $exe $out/${side%%:*}; rm -f $bench
    echo "${side%%:*} $(git rev-parse HEAD)" >> $out/commits.log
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
fi
