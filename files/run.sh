#!/bin/bash
# Argument: the folder of the workspace. Needs HEAD_SHA and PAR_SHA.
set -u
R=${1:?} F=$1/files L=$1/logs; mkdir -p $L $R/bin; cd $R || exit 9
export CARGO_INCREMENTAL=0 CARGO_PROFILE_DEV_DEBUG=0 CARGO_PROFILE_TEST_DEBUG=0 CARGO_TERM_COLOR=never NO_COLOR=1
K=native/rust/crates CT="cargo test --manifest-path native/rust/Cargo.toml --profile unit-perf"
NEW="--test clip_absolute_text --test clip_scroll_offset --test computed_overflow"
say() { echo "$(date +%T) $*" | tee -a $L/summary.txt; }
ran() { grep -hE '^test result' $L/$1.log | awk '{p+=$4;f+=$6;i+=$8} END{printf "%d passed, %d failed, %d ignored in %d files",p,f,i,NR}'; }
failed() { grep -hE '^test .*FAILED' $L/$1.log | grep -v '^test result' | awk '{print $2}' | sort | tr '\n' ' '; }
for s in head:$HEAD_SHA par:$PAR_SHA; do d=${s%%:*}; [ "$(git -C $d rev-parse HEAD)" = "${s#*:}" ] || { say "wrong commit"; exit 9; }; say "$d $(git -C $d rev-parse HEAD 'HEAD^{tree}' | tr '\n' ' ') changed $(git -C $d status --short | wc -l)"; done
# The parent's product code with the new tests. cascade.rs keeps the parent's product part and gets the head's tests.
cp head/$K/bake-core/tests/{clip_absolute_text,clip_scroll_offset,computed_overflow}.rs par/$K/bake-core/tests/
C=$K/bake-css/src/resolver/cascade.rs; cp par/$C keep.rs; { sed '/^#\[cfg(test)\]/,$d' keep.rs; sed -n '/^#\[cfg(test)\]/,$p' head/$C; } > par/$C
for s in head par; do cp $F/acc_pairs.rs $s/$K/bake-core/tests/; done
pairs() { # side
  b=$(grep -oE "\([^)]*/acc_pairs-[0-9a-f]+\)" $L/build-$1.log | tail -1 | tr -d '()'); case $b in /*) ;; *) b=$R/$2/$b;; esac; cp $b $R/bin/$1
  for t in View ScrollView; do for p in 0 1 2 3 4; do echo "$t $p"; done; done | xargs -P4 -L1 bash -c 'ACC_TAG=$1 ACC_PART=$2 ACC_OUT='$L/pairs-$1'-$1-$2.txt '$R/bin/$1' > '$L/pairs-$1'-$1-$2.out 2>&1 || echo "FAILED $1 $2"' x
  say "pairs $1: $(cat $L/pairs-$1-*.txt | wc -l) rows"; }
side() { s=$1; cd $R/$s; export CARGO_TARGET_DIR=$R/t-$s CARGO_BUILD_JOBS=2
  $CT -p bake-core --features url-ffi --test acc_pairs --no-run > $L/build-$s.log 2>&1 || { say "no build $s"; tail -40 $L/build-$s.log; return; }; say "built $s"
  pairs $s $s
  $CT -p bake-core --features url-ffi --no-fail-fast $NEW > $L/new-$s.log 2>&1; say "NEW $s: $(ran new-$s) | failed: $(failed new-$s)"
  $CT -p bake-css --lib > $L/css-$s.log 2>&1; say "CSS $s: $(ran css-$s) | failed: $(failed css-$s)"; }
side head & side par & wait
# At the same time: the tests of the two crates at the head on the clean commit, and a wrong control (the version that the review blocked) in its own tree.
git -C $R/head worktree add --detach $R/ctl $HEAD_SHA > /dev/null 2>&1
all() { cd $R/head; export CARGO_TARGET_DIR=$R/t-head CARGO_BUILD_JOBS=3; rm $K/bake-core/tests/acc_pairs.rs; say "head changed files $(git status --short | wc -l)"
  timeout 480 $CT -p bake-css -p bake-core --features bake-core/url-ffi --no-fail-fast > $L/all.log 2>&1; say "ALL head exit $?: $(ran all) | failed: $(failed all)"; }
control() { cd $R/ctl; export CARGO_TARGET_DIR=$R/t-ctl CARGO_BUILD_JOBS=2; cp $F/acc_pairs.rs $K/bake-core/tests/
  perl -0pi -e 's/if !scrolls\(x\) && !scrolls\(y\) \{/if n.kind == Tag::ScrollView && !scrolls(x) && !scrolls(y) {/' $K/bake-core/src/doc/computed_style.rs; say "control: $(git diff --stat | tail -1)"
  $CT -p bake-core --features url-ffi --test acc_pairs --no-run > $L/build-control.log 2>&1 && pairs control ctl
  $CT -p bake-core --features url-ffi --no-fail-fast $NEW > $L/new-control.log 2>&1; say "NEW control: $(ran new-control) | failed: $(failed new-control)"; }
all & control & wait
