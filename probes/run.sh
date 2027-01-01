# The acceptance checks of one commit in Linux. $W: head/ par/ probes/. $L: logs.
K=native/rust/crates M=native/rust/Cargo.toml; DEADLINE=$(( $(date +%s) + 4300 )); export CARGO_TARGET_DIR=$W/t CARGO_BUILD_BUILD_DIR=$W/t ACC_CASES=$W/probes/cases.tsv
s() { n=$1; shift; left=$((DEADLINE-$(date +%s))); [ $left -lt 120 ] && { echo "## $n NOT-STARTED"; return 99; }
  t=$(date +%s); timeout ${MAX:-900} "$@" > $L/$n.log 2>&1 </dev/null; r=$?; echo "## $n exit $r $(( $(date +%s)-t ))s"; return $r; }
errors() { grep -A9 -E '^error' $L/$1.log | head -60; }
for x in head par; do mkdir -p $L/$x $W/b-$x; done
# The commit's tests before any probe is added.
T="cargo test --manifest-path $M --profile unit-perf --features bake-core/url-ffi --no-fail-fast -p bake-css -p bake-core -p bake-abi -p bake-host-android --lib --test text_shadow_color --test inherited_text_shadow"
cd $W/head; s own-tests $T; grep -hE '^test .*FAILED|test result|^error' $L/own-tests.log; grep -cE '^test .* ok$' $L/own-tests.log
node $W/probes/par_tests.mjs $W/head $W/par || echo "par_tests failed"
node $W/probes/sides.mjs $W/probes $W/head $W/par || exit 1
echo "== 1. Own cases"
for x in head par; do cd $W/$x; export ACC_OUT=$L/$x; [ $x = head ] && y= || y=p; export CARGO_TARGET_DIR=$W/t$y CARGO_BUILD_BUILD_DIR=$W/t$y
  s cases-$x cargo test --manifest-path $M --profile unit-perf -p bake-abi -p bake-host-android --no-fail-fast --lib -- --nocapture acc_ rv_abi || errors cases-$x
  grep -hE 'ACC |^ABI|panicked' $L/cases-$x.log | grep -v 'runs only true' | cut -c1-230
  s cost-$x cargo test --manifest-path $M --profile unit-perf -p bake-core --features url-ffi --test rv_cost -- --nocapture || errors cost-$x; grep -ho 'COST.*' $L/cost-$x.log > $L/c-$x
  ACC_OUT=$W/b-$x s baked-write-$x cargo test --manifest-path $M --profile unit-perf -p bake-core --features url-ffi --test acc_baked -- --nocapture || errors baked-write-$x
done
echo "calls: $(wc -l < $L/c-head) rows; < head > parent"; sed 's/{.*//' $L/c-head > $L/d1; sed 's/{.*//' $L/c-par > $L/d2; diff $L/d1 $L/d2
echo "host calls by kind differ in $(diff <(sed 's/typography [0-9]*//' $L/c-head) <(sed 's/typography [0-9]*//' $L/c-par) | grep -c '^<') rows"
echo "baked files that differ: $(diff -rq $W/b-head $W/b-par | wc -l) of $(ls $W/b-head | wc -l)"
export CARGO_TARGET_DIR=$W/t CARGO_BUILD_BUILD_DIR=$W/t; cd $W/head; ACC_FROM=$W/b-par ACC_OUT=$W/b-head s baked-read cargo test --manifest-path $M --profile unit-perf -p bake-core --features url-ffi --test acc_baked -- --nocapture; grep -h 'BAKED\|panicked' $L/baked-read.log
export CARGO_TARGET_DIR=$W/tp CARGO_BUILD_BUILD_DIR=$W/tp; cd $W/par; s new-tests-on-parent cargo test --manifest-path $M --profile unit-perf -p bake-core -p bake-abi -p bake-host-android --features bake-core/url-ffi --no-fail-fast --lib --test inherited_text_shadow -- a_new_text_color_sends_no_shadow a_shadow_without_a_color each_text_colors a_shadow_passes_on the_color_follows a_color_transition a_restored_file
grep -hE '^test ' $L/new-tests-on-parent.log
cmp -s $L/par/ios.tsv $L/head/ios.tsv && echo "PARENT IS NOT ANOTHER PROGRAM"
node $W/probes/compare.mjs $W/probes/truth.tsv $L/par $L/head
echo "== 2. The real painter, bake-host-gpui with a stub in place of Hermes"
export CARGO_TARGET_DIR=$W/tg CARGO_BUILD_BUILD_DIR=$W/tg; G="cargo test --manifest-path $M --profile unit-perf -p bake-host-gpui --lib"
cd $W/head; cargo fetch --manifest-path $M > $L/fetch.log 2>&1; for f in ~/.cargo/registry/src/*/xattr-0.2.3/src/sys/mod.rs; do sed -i 's/::libc::ENOATTR;/::libc::ENODATA;/' $f; done
for x in head par; do cd $W/$x; export ACC_OUT=$L/$x; [ $x = head ] && y= || y=p; export CARGO_TARGET_DIR=$W/tg$y CARGO_BUILD_BUILD_DIR=$W/tg$y
  s gpui-$x $G -- --nocapture acc_gpui rv_pictures shadow_tests || errors gpui-$x; grep -hE 'ACC |PICTURES|^test .*shadow_tests|panicked|test result' $L/gpui-$x.log | cut -c1-260; done
node $W/probes/compare.mjs $W/probes/truth.tsv $L/par $L/head
echo "== 3. Wrong changes: the commit's tests, then my cases"
mutant() { mn=$1 f=$K/$2; cd $W/head; mkdir -p $L/m-$mn; export ACC_OUT=$L/m-$mn; cp $f $W/keep.rs; perl -0pi -e "$3" $f; cmp -s $f $W/keep.rs && { echo "MUTANT $mn did not apply"; return; }
  if [ "$4" = gpui ]; then export CARGO_TARGET_DIR=$W/tg CARGO_BUILD_BUILD_DIR=$W/tg; s mutant-$mn $G -- shadow_tests acc_gpui; else export CARGO_TARGET_DIR=$W/t CARGO_BUILD_BUILD_DIR=$W/t; s mutant-$mn $T; fi; r=$?
  echo "MUTANT $mn exit $r noticed by: $(grep -hE '^test .*FAILED' $L/mutant-$mn.log | awk '{print $2}' | sort -u | tr '\n' ' ') $(grep -m2 '^error\[' $L/mutant-$mn.log)"
  node $W/probes/compare.mjs $W/probes/truth.tsv $L/head $L/m-$mn $mn | grep -E '^CMP' | grep -v 'no rows'; cp $W/keep.rs $f; touch $f; }
mutant gpui-opaque bake-host-gpui/src/element/text_paint.rs 's/text_shadow, self\.color_argb\)/text_shadow, self.color_argb | 0xff00_0000)/' gpui
mutant no-mark bake-core/src/text_extras.rs 's/Some\(share\) => write!\(out, "c\{share\}"\)/Some(_) => write!(out, "{}", rgba_to_argb_u32(layer.color))/'
mutant skip-self bake-core/src/text_extras.rs 's/(fn nearest_text_shadow.*?)successors\(Some\(node\),/$1successors(node.parent.as_ref(),/s'
mutant always-dark bake-css/src/effects.rs 's/if scheme == ColorScheme::Dark \{ dark \} else \{ light \}/if scheme == ColorScheme::Dark { dark } else { dark }/'
mutant layers-off-by-one bake-css/src/effects.rs 's/self\.current\.get\(i\)/self.current.get(i.min(1))/'
mutant mix-as-own bake-css/src/effects.rs 's/CurrentColorAlpha\(share\) => Some\(\*share\)/CurrentColorAlpha(_) => None/'
echo "END $(date +%T)"
