# The checks of one change in Linux. $W: the folder with head/ old/ par/ probes/. $L: logs.
. $W/probes/heads.env; K=native/rust/crates M=native/rust/Cargo.toml; DEADLINE=$(( $(date +%s) + 4300 ))
export CARGO_TARGET_DIR=$W/t CARGO_BUILD_BUILD_DIR=$W/t
s() { n=$1; shift; left=$((DEADLINE-$(date +%s))); [ $left -lt 120 ] && { echo "## $n NOT-STARTED"; return 99; }
  t=$(date +%s); timeout ${MAX:-900} "$@" > $L/$n.log 2>&1 </dev/null; r=$?; echo "## $n exit $r $(( $(date +%s)-t ))s"; return $r; }
# A path in the output is absolute, or it starts where cargo ran.
exe() { e=$(grep -oE "Executable .*\([^)]*\)" $L/$1.log | sed 's/.*(//; s/)$//' | grep -E "/$2-[0-9a-f]+$" | tail -1); case "$e" in "") ;; /*) echo "$e" ;; *) echo "$PWD/$e" ;; esac; }
errors() { grep -A9 -E '^error' $L/$1.log | head -${2:-60}; }
sides="head old par"
echo "product files that differ, head and old: $(diff -rq $W/head/$K $W/old/$K | wc -l)"
node $W/probes/par_tests.mjs $W/head $W/par || echo "par_tests failed"
node $W/probes/sides.mjs $W/probes $W/head $W/old $W/par || exit 1

echo "== 1. The real core on three sides"
each() { ids=; for x in $sides; do "$@" $x & ids="$ids $!"; done; wait $ids; } # one process for each side
# Each side has a build folder of its own: cargo takes the three trees for the same workspace.
build() { x=$1; cd $W/$x; export CARGO_TARGET_DIR=$W/t-$x CARGO_BUILD_BUILD_DIR=$W/t-$x CARGO_BUILD_JOBS=2
  s build-$x cargo test --manifest-path $M --profile unit-perf -p bake-core --features url-ffi --no-run --test rv_values --test rv_cost --test rv_random --test rv_codec || errors build-$x
  for n in values cost random codec; do e=$(exe build-$x rv_$n); [ -n "$e" ] && cp $e $W/$n-$x; done; }
differ() { for p in "head old" "head par" "old par"; do set -- $1 $p; if cmp -s $W/$1-$2 $W/$1-$3; then echo "SAME PROGRAM $1: $2 and $3, no result"; exit 1; fi; done; echo "$1: three different programs"; }
one_random() { [ -x $W/$3-$5 ] || return; RV_BASE=$2 RV_SEEDS=1500 RV_OUT=$L/random-$5$1.rows timeout 400 $W/$3-$5 $4 --nocapture > $L/random-$5$1.txt 2>&1; echo "random$1 $5 exit $?"; }
random() { # name, first seed, program suffix
  each one_random "$1" $2 $3 "$4"
  for x in $sides; do echo "$x$1"; grep -hE '^(RANDOM|STALE|COLOR)|panicked' $L/random-$x$1.txt | head -8; done
  for p in "par head" "par old" "old head"; do set -- $1 $2 $3 $p; node $W/probes/cmp.mjs $L ${4}$1 ${5}$1; done; }
T="cargo test --manifest-path $M --profile unit-perf -p bake-css -p bake-core -p bake-abi -p bake-host-android --features bake-core/url-ffi --no-fail-fast"
mutant() { mn=$1 f=$K/$2 how=$4; cp $f $L/keep-$lane.rs; perl -0pi -e "$3" $f
  if cmp -s $f $L/keep-$lane.rs; then echo "MUTANT $mn did not apply"; return; fi
  if [ "$how" = gpui ]; then s mutant-$mn $G shadow; else s mutant-$mn $T --lib --test text_shadow_color --test inherited_text_shadow; fi; r=$?
  echo "MUTANT $mn $([ $r = 0 ] && echo SURVIVED || { [ $r = 99 ] && echo not run || echo noticed; }): $(grep -E '^test .*FAILED' $L/mutant-$mn.log | awk '{print $2}' | sort -u | tr '\n' ' ') $(grep -m2 '^error' $L/mutant-$mn.log | tr '\n' ' ')"; cp $L/keep-$lane.rs $f; touch $f; }
# Two lanes: each has its own target folder, and a wrong change never touches a tree that another lane builds.
painter() { lane=g; export CARGO_TARGET_DIR=$W/tg CARGO_BUILD_BUILD_DIR=$W/tg CARGO_BUILD_JOBS=3
echo "== 3. The real painter, bake-host-gpui with a stub in place of Hermes"
G="cargo test --manifest-path $M --profile unit-perf -p bake-host-gpui --lib"
cd $W/head; cargo fetch --manifest-path $M > $L/fetch.log 2>&1
for f in ~/.cargo/registry/src/*/xattr-0.2.3/src/sys/mod.rs; do sed -i 's/::libc::ENOATTR;/::libc::ENODATA;/' $f; grep -c 'libc::ENODATA;' $f; done
paint_build() { x=$1; cd $W/$x; export CARGO_TARGET_DIR=$W/tg-$x CARGO_BUILD_BUILD_DIR=$W/tg-$x CARGO_BUILD_JOBS=2 MAX=900
  s gpui-build-$x $G --no-run || { errors gpui-build-$x 150; return 1; }
  e=$(exe gpui-build-$x bake_host_gpui); [ -n "$e" ] && cp $e $W/gpui-$x; }
paint_build head || return
for x in old par; do cp -a $W/tg-head $W/tg-$x; find $W/$x/native/rust -type f -exec touch {} +; done
paint_build old & b1=$!; paint_build par & b2=$!; wait $b1 $b2; MAX=
export CARGO_TARGET_DIR=$W/tg-head CARGO_BUILD_BUILD_DIR=$W/tg-head
P=scene::content::rv_tests
for x in $sides; do [ -x $W/gpui-$x ] || continue; cd $W/$x/$K/bake-host-gpui
  timeout 200 $W/gpui-$x $P::values --nocapture > $L/values-$x-gpui.txt 2>&1; echo "gpui values $x exit $?"; grep -h panicked $L/values-$x-gpui.txt
  timeout 200 $W/gpui-$x $P::rv_pictures --nocapture > $L/pictures-$x.txt 2>&1; echo "gpui pictures $x exit $?"; grep -hE '^PICTURES|panicked' $L/pictures-$x.txt
  timeout 300 $W/gpui-$x shadow > $L/gpui-shadow-$x.txt 2>&1; echo "gpui shadow tests $x exit $?"; grep -hE '^test |left:|right:' $L/gpui-shadow-$x.txt
  timeout 300 $W/gpui-$x --test-threads=2 scene:: element:: text_shadows backdrop > $L/gpui-near-$x.txt 2>&1; echo "gpui scene, element, text, backdrop $x exit $?"; grep -hE '^test .*FAILED|test result' $L/gpui-near-$x.txt
done
if [ -x $W/gpui-head ] && [ -x $W/gpui-par ]; then differ gpui
  node $W/probes/pieces.mjs $L par head -gpui; node $W/probes/pieces.mjs $L par old -gpui | grep '^PIECES'
  export RV_FLAT=1; random -ga 0 gpui $P::random; export RV_FLAT=0
  random -gb 7210000 gpui $P::random
  random -gc 0 gpui $P::random
  for x in $sides; do RV_RUNS=1 timeout 200 $W/gpui-$x $P::values --nocapture > $L/values-$x-gpui-runs.txt 2>&1; echo "gpui values with raw runs $x exit $?"; done
  node $W/probes/pieces.mjs $L par head -gpui-runs; node $W/probes/pieces.mjs $L par old -gpui-runs | grep '^PIECES'
  export RV_RUNS=1; random -gr 31000000 gpui $P::random; export RV_RUNS=0
fi
if [ -x $W/gpui-head ]; then cd $W/head; MAX=600
mutant gpui-paragraph-color bake-host-gpui/src/element/text_paint.rs 's/text_shadow, self\.color_argb\)/text_shadow, match &self.rec.content { PaintContent::Text { color_argb, .. } => *color_argb, _ => 0 })/' gpui
mutant gpui-run-without-shadow bake-host-gpui/src/scene/content.rs 's/if n\.css_computed\.is_none\(\) && matches/if false && matches/' gpui
f=$K/bake-host-gpui/src/scene/content.rs; cp $f $L/keep-w.rs; perl -0pi -e 's/if n\.css_computed\.is_none\(\) && matches/if false && matches/' $f
s seen-gpui-run $G --no-run || errors seen-gpui-run; e=$(exe seen-gpui-run bake_host_gpui); RV_RUNS=1 $e $P::values --nocapture > $L/values-seen-gpui-run.txt 2>&1; cp $L/keep-w.rs $f
echo "SEEN gpui-run-without-shadow: $(diff <(grep -h VALUE $L/values-head-gpui-runs.txt) <(grep -h VALUE $L/values-seen-gpui-run.txt) | grep -c '^>') of $(grep -c VALUE $L/values-seen-gpui-run.txt) rows differ from the head"
fi
}
painter > $L/painter.out 2>&1 & painter=$!
each build
differ values; differ random
values() { timeout 200 $W/values-$1 --nocapture > $L/values-$1.txt 2>&1; echo "values $1 exit $?"; }
each values
node $W/probes/pieces.mjs $L par head; node $W/probes/pieces.mjs $L par old | grep '^PIECES'
runs_values() { RV_RUNS=1 timeout 200 $W/values-$1 --nocapture > $L/values-$1-runs.txt 2>&1; echo "values with raw runs $1 exit $?"; }
each runs_values; node $W/probes/pieces.mjs $L par head -runs; node $W/probes/pieces.mjs $L par old -runs | grep '^PIECES'
echo "== value rows of the head, set text against raw runs, unequal: $(diff <(grep -h ^VALUE $L/values-head.txt) <(grep -h ^VALUE $L/values-head-runs.txt) | tee $L/runs-diff.txt | grep -c '^>')"; head -20 $L/runs-diff.txt | cut -c1-200
grep -h '^RUNONLY' $L/values-head.txt
export RV_FLAT=1; random -a 0 random; export RV_FLAT=0
random -b 7210000 random
random -c 0 random
export RV_RUNS=1; random -r 31000000 random; export RV_RUNS=0
cost() { timeout 200 $W/cost-$1 --nocapture > $L/cost-$1.txt 2>&1; echo "cost $1 exit $?"; }
each cost; for x in $sides; do grep -h ^COST $L/cost-$x.txt | sed 's/{.*//' > $L/c-$x; done
echo "== calls, $(wc -l < $L/c-head) rows, < head > parent"; diff $L/c-head $L/c-par; echo "== calls, head and old differ in $(diff $L/c-head $L/c-old | grep -c '^<') rows"
grep -h 'run only' $L/c-head
mkdir -p $W/tmp; for x in $sides; do mkdir -p $W/c-$x; RV_WRITE=$W/c-$x timeout 60 $W/codec-$x > $L/codec-w-$x.txt 2>&1; done
codec() { RV_WRITE=$W/tmp RV_READ=$W/c-$1 timeout 60 $W/codec-$2 --nocapture > $L/codec-$1-to-$2.txt 2>&1; echo "== codec bytes of $1, reader of $2, exit $?"; grep -h CODEC $L/codec-$1-to-$2.txt; }
codec par head; codec head par; codec old head; codec head old; codec head head

cp -a $W/head $W/mv; cd $W/mv; export CARGO_TARGET_DIR=$W/t-mv CARGO_BUILD_BUILD_DIR=$W/t-mv; f=$K/bake-core/src/text_extras.rs
perl -0pi -e 's/(fn nearest_text_shadow.*?)successors\(Some\(node\), \|n\| n\.parent\.as_ref\(\)\)/$1successors(Some(node), |_| None)/s' $f; cmp -s $f $W/head/$f && echo "did not apply"
s seen-own-style-only cargo test --manifest-path $M --profile unit-perf -p bake-core --features url-ffi --no-run --test rv_values || errors seen-own-style-only
RV_RUNS=1 $(exe seen-own-style-only rv_values) --nocapture > $L/values-seen-own.txt 2>&1
echo "SEEN own-style-only: $(diff <(grep -h VALUE $L/values-head-runs.txt) <(grep -h VALUE $L/values-seen-own.txt) | grep -c '^>') of $(grep -c VALUE $L/values-seen-own.txt) rows differ from the head"
wait $painter; cat $L/painter.out
echo "END $(date +%T)"
