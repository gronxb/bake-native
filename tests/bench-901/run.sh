#!/bin/zsh
# Time per frame of a transition with layout listeners that commit nothing, `main` against #901. Not for main.
#   run.sh build <main> <commit of #901> <output dir>   in a clean checkout; the same HEAD is checked out again at the end
#   run.sh try <output dir>        each side once: the counters are checked, no time is printed
#   run.sh control <output dir>    first: old against old, nothing else may run
#   run.sh pairs <output dir>      old against new, nothing else may run
# 40 pairs, the order changes in every pair. Limit, set before the run: at most 0.1 ms more per frame at the upper end
# of the 95 % range, in each `call-` row and in `host-fixed-layout-100`. shared_bench.rs says what each row is.
set -euo pipefail
here=${0:A:h}
if [[ $1 == build ]]; then
  root=$(git rev-parse --show-toplevel) out=${4:A}
  [[ -z "$(git status --porcelain)" ]] || { echo "checkout is not clean"; exit 1 }
  mkdir -p $out
  # The checkout below changes this folder, so the work goes on from a copy.
  [[ $here == $out ]] || { cp $here/{shared_bench.rs,pairs.py,run.sh} $out/; exec $out/run.sh "$@" }
  cd $root; tests=native/rust/crates/bake-jsi/tests; head=$(git symbolic-ref -q --short HEAD || git rev-parse HEAD)
  old=$(git rev-parse --verify "$2^{commit}") new=$(git rev-parse --verify "$3^{commit}")
  clean() { rm -f $tests/shared_bench.rs $tests/shared.js $tests/side.rs; }
  trap 'clean; git checkout -q $head' EXIT
  : > $out/commits.log
  for side in before:$old after:$new; do
    name=${side%%:*} at=${side#*:}
    # Each side has its own Rust and its own JavaScript.
    clean; git checkout -q --detach $at; cp $out/shared_bench.rs $tests/
    for file in layout-event.js signal/layout-events.js; do cat packages/core/src/$file; done \
      | sed -E '/^import /d; s/^export (async )?(function|const) /\1\2 /' > $tests/shared.js
    body=false; [[ $name == after ]] && body='(*doc).take_layout_report()'
    print -r -- "const NEW: bool = $([[ $name == after ]] && echo true || echo false);
unsafe fn take_layout_report(${${name:#after}:+_}doc: *mut Doc<MockHostConfig>) -> bool { $body }" > $tests/side.rs
    log=$out/build-$name.log
    CARGO_BUILD_BUILD_DIR=$out/target CARGO_PROFILE_RELEASE_STRIP=false cargo test --release --locked --manifest-path native/rust/Cargo.toml -p bake-jsi \
      --test shared_bench --no-run --target-dir $out/target 2>&1 | tee $log
    cp $(sed -n 's/.*Executable.*(\(.*_bench-[0-9a-f]*\)).*/\1/p' $log) $out/$name
    cp $tests/shared.js $out/$name.js; cp $tests/side.rs $out/$name.rs; echo "$name $at" >> $out/commits.log
  done
elif [[ $1 == try ]]; then
  for side in before after; do echo "$side"; ${2:A}/$side bench --exact --ignored --nocapture --test-threads 1 | grep -E 'CALLS|panicked|test result'; done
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
