#!/bin/bash
# Arguments: the folder of the workspace. Needs HEAD_SHA, PAR_SHA and DEADLINE (epoch seconds).
set -u
R=${1:?} F=$1/files L=$1/logs; mkdir -p $L/seeds $R/bin; cd $R || exit 9
export CARGO_INCREMENTAL=0 CARGO_PROFILE_DEV_DEBUG=0 CARGO_PROFILE_TEST_DEBUG=0 CARGO_TERM_COLOR=never NO_COLOR=1
K=native/rust/crates CT="cargo test --manifest-path native/rust/Cargo.toml --profile unit-perf"
say() { echo "$(date +%T) $*" | tee -a $L/summary.txt; }
part() { n=$1; shift; t=$(date +%s); "$@" > $L/$n.log 2>&1 </dev/null; r=$?; say "## $n exit $r $(( $(date +%s)-t ))s"; return $r; }
ran() { grep -hE '^test result' $L/$1.log 2>/dev/null | awk '{p+=$4;f+=$6;i+=$8} END{printf "%d passed, %d failed, %d ignored in %d files",p,f,i,NR}'; }
failed() { grep -hE '^test .*FAILED' $L/$1.log | awk '{print $2}' | sort -u | tr '\n' ' ' | cut -c1-900; }
for s in head:$HEAD_SHA par:$PAR_SHA; do [ "$(git -C ${s%%:*} rev-parse HEAD)" = "${s#*:}" ] || { say "wrong commit in ${s%%:*}"; exit 9; }; say "${s%%:*} $(git -C ${s%%:*} rev-parse HEAD 'HEAD^{tree}' HEAD:native | tr '\n' ' ') changed files $(git -C ${s%%:*} status --short | wc -l)"; done
git -C head worktree add --detach $R/kind $HEAD_SHA > /dev/null 2>&1; git -C head worktree add --detach $R/head2 $HEAD_SHA > /dev/null 2>&1
apply() { line=$(grep "^$2|" $F/mutants.txt); rest=${line#*|}; perl -0pi -e "${rest#*|}" $1/$K/${rest%%|*}; }
apply kind kind-back; say "the blocked version again: $(git -C kind diff --stat | tail -1)"
inject() { echo 'pub static RV_VISITS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);' >> $1/$K/bake-core/src/node.rs
  perl -0pi -e 's/(if !layout_ran [^\n]*dirty == 0 && !lift_recheck \{\n\s*return;\n\s*\}\n)/$1        crate::node::RV_VISITS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);\n/' $1/$K/bake-core/src/doc/host_apply.rs
  c=$(grep -c RV_VISITS $1/$K/bake-core/src/doc/host_apply.rs); [ $c = 1 ] || { say "counter in $1: $c"; exit 9; }; cp $F/probes/*.rs $1/$K/bake-core/tests/; }
bin() { grep -oE "\([^)]*/$1-[0-9a-f]+\)" $2 | tail -1 | tr -d '()'; }
build() { side=$1; shift; for n in "$@"; do ( cd $side; CARGO_TARGET_DIR=$R/t-$side part build-$n-$side $CT -p bake-core --features url-ffi --test $n --no-run ) || { grep -A12 '^error' $L/build-$n-$side.log | head -60; touch $R/bad; continue; }; b=$(bin $n $L/build-$n-$side.log); case $b in /*) ;; *) b=$R/$side/$b;; esac; cp $b $R/bin/$n-$side; done; }
for s in head par kind; do inject $s; done
# PART: `seeds` is the random pages and the wrong changes, `rest` everything else.
if [ "$PART" = seeds ]; then H="rv_random rv_own rv_uses" P=rv_random; else H="rv_mix rv_full rv_own rv_uses rv_page rv_calls rv_places rv_events rv_text" P=$H; fi
( export CARGO_BUILD_JOBS=2; build head $H ) &
( export CARGO_BUILD_JOBS=2; build par $P ) &
wait; [ -e $R/bad ] && { say "a probe does not compile"; exit 8; }
[ "$PART" = seeds ] || build kind rv_mix rv_own rv_full
[ -e $R/bad ] && { say "a probe does not compile"; exit 8; }
# 1. Values, calls, events.
# One line for each run: what, side, part. At most 3 at a time, for the memory.
job() { case $1 in
  mix) $R/bin/rv_mix-$2 --nocapture > $L/mix-$2.txt 2>&1; r=$?; n=$(grep -c 'MIX ' $L/mix-$2.txt);;
  full) RV_PART=$3 RV_OUT=$L/full-$2-$3.txt $R/bin/rv_full-$2 > $L/full-$2-$3.out 2>&1; r=$?; n=$(wc -l < $L/full-$2-$3.txt);;
  own) RV_FROM=1 RV_SEEDS=16000 RV_OUT=$L/own-$2.txt $R/bin/rv_own-$2 > $L/own-$2.out 2>&1; r=$?; n=$(wc -l < $L/own-$2.txt);;
  page) RV_OUT=$L/page-$2.txt $R/bin/rv_page-$2 > $L/page-$2.out 2>&1; r=$?; n=$(wc -l < $L/page-$2.txt);;
  uses) RV_OUT=$L/uses-$2.txt $R/bin/rv_uses-$2 > $L/uses-$2.out 2>&1; r=$?; n=$(wc -l < $L/uses-$2.txt);;
  *) timeout 900 $R/bin/rv_$1-$2 --nocapture --test-threads 1 > $L/$1-$2.txt 2>&1; r=$?; n=$(wc -l < $L/$1-$2.txt);;
esac; echo "run $* exit $r lines $n"; }
export -f job; export L R
list() { if [ "$PART" = seeds ]; then echo "own head"; echo "uses head"; return; fi
  for s in head par; do for p in 0 1 2 3; do echo "full $s $p"; done; for n in mix own uses page calls places events text; do echo "$n $s"; done; done; echo "full kind 0"; echo "mix kind"; echo "own kind"; }
list | xargs -P3 -L1 bash -c 'job "$0" "$@"' > $L/runs.txt; cat $L/runs.txt | tee -a $L/summary.txt
if [ "$PART" = seeds ]; then
# 2. Random pages. A process for 200 seeds, since a document of a test is not freed in full.
chunk() { RV_BATCH=1 RV_FROM=$3 RV_SEEDS=200 RV_SECS=3000 RV_CLIPS=$4 RV_OUT=$L/seeds/$2-$1-$(printf %07d $3) $R/bin/rv_random-$1 rv_random --nocapture > $L/seeds/$2-$1-$3.out 2>&1 || echo "FAILED $*"; }
export -f chunk
set_of() { for s in par head; do for ((i=$2;i<$3;i+=200)); do echo "$s $1 $i $4"; done; done | xargs -P4 -L1 bash -c 'chunk "$0" "$@"' > $L/chunks-$1.txt; say "random $1: processes that failed $(wc -l < $L/chunks-$1.txt)"
  for s in par head; do cat $L/seeds/$1-$s-0?????? > $L/$1-$s.txt; say "random $1 $s: $(wc -l < $L/$1-$s.txt) sequences, panics $(grep -c panic $L/$1-$s.txt)"; done
  node $F/rw.mjs $L/$1-par.txt $L/$1-head.txt > $L/rw-$1.txt; say "sequences right to wrong in $1: $(wc -l < $L/rw-$1.txt)"; rm -r "${L:?}/seeds"; mkdir $L/seeds; }
set_of clip 40000 104000 1; set_of plain 40000 54800 0; set_of mine 300000 340000 1
for s in par head; do RV_BATCH=1 RV_SECS=900 RV_LIST=$F/old-seeds.txt RV_OUT=$L/old-$s.txt $R/bin/rv_random-$s rv_random --nocapture > $L/old-$s.list 2>&1; say "old cases $s exit $?"; done
for set in clip mine plain; do c=1; [ $set = plain ] && c=0; for s in par head; do [ -s $L/rw-$set.txt ] && RV_BATCH=1 RV_SECS=900 RV_CLIPS=$c RV_LIST=$L/rw-$set.txt RV_OUT=$L/again-$set-$s.txt $R/bin/rv_random-$s rv_random --nocapture > $L/again-$set-$s.list 2>&1; done; done
rm -rf "${R:?}/t-par" "${R:?}/t-head"; for s in head kind; do git -C $s checkout -q -- .; rm "${R:?}/${s:?}/${K:?}"/bake-core/tests/rv_*.rs; done; exit 0
fi
# 3. The tests of the commit, on clean sources. Its new ones on the product code of the parent and of the blocked version.
for s in head par kind; do git -C $s checkout -q -- .; rm "${R:?}/${s:?}/${K:?}"/bake-core/tests/rv_*.rs; say "$s changed files $(git -C $s status --short | wc -l)"; done
apply kind kind-back
for s in head par; do for f in clip_absolute_text clip_scroll_offset; do cp $F/keep_$f.rs $s/$K/bake-core/tests/; done; done
cp head/$K/bake-core/tests/{clip_absolute_text,clip_scroll_offset,computed_overflow}.rs par/$K/bake-core/tests/
C=par/$K/bake-css/src/resolver/cascade.rs; cp $C $R/keep.rs; { sed '/^#\[cfg(test)\]/,$d' $R/keep.rs; sed -n '/^#\[cfg(test)\]/,$p' head/$K/bake-css/src/resolver/cascade.rs; } > $C
NEW="--test clip_absolute_text --test clip_scroll_offset --test computed_overflow"
for s in head par kind; do ( export CARGO_BUILD_JOBS=2; k="--test keep_clip_absolute_text --test keep_clip_scroll_offset"; [ $s = kind ] && k=; cd $s; CARGO_TARGET_DIR=$R/t-$s part new-$s $CT -p bake-core --features url-ffi --no-fail-fast $NEW $k; say "NEW $s: $(ran new-$s) | failed: $(failed new-$s)" ) & done; wait
( cd par; CARGO_TARGET_DIR=$R/t-par part cascade-par $CT -p bake-css --lib ); say "CASCADE parent: $(ran cascade-par) | failed: $(failed cascade-par)"
rm "${R:?}/head/${K:?}"/bake-core/tests/keep_*.rs
( cd head; CARGO_TARGET_DIR=$R/t-head part all-head $CT -p bake-css -p bake-core -p bake-host -p bake-abi -p bake-host-android --features bake-core/url-ffi --no-fail-fast ); say "ALL head: $(ran all-head) | failed: $(failed all-head)"
rm -rf "${R:?}/t-par" "${R:?}/t-head"; df -h / | tail -1
