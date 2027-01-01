# The checks of one change in Linux. $W: the folder with head/ old/ par/ probes/. $L: logs.
. $W/probes/heads.env; K=native/rust/crates M=native/rust/Cargo.toml; DEADLINE=$(( $(date +%s) + 4300 ))
export CARGO_TARGET_DIR=$W/t
s() { n=$1; shift; left=$((DEADLINE-$(date +%s))); [ $left -lt 120 ] && { echo "## $n NOT-STARTED"; return 99; }
  t=$(date +%s); timeout ${MAX:-900} "$@" > $L/$n.log 2>&1 </dev/null; r=$?; echo "## $n exit $r $(( $(date +%s)-t ))s"; return $r; }
exe() { grep -oE "Executable .*\($CARGO_TARGET_DIR[^)]*" $L/$1.log | sed 's/.*(//' | grep -E "/$2-[0-9a-f]+$" | tail -1; }
errors() { grep -A9 -E '^error' $L/$1.log | head -${2:-60}; }
sides="head old par"
echo "product files that differ, head and old: $(diff -rq $W/head/$K $W/old/$K | wc -l)"
node $W/probes/par_tests.mjs $W/head $W/par || echo "par_tests failed"
node $W/probes/sides.mjs $W/probes $W/head $W/old $W/par || exit 1

echo "== 1. The real core on three sides"
for x in $sides; do cd $W/$x
  s build-$x cargo test --manifest-path $M --profile unit-perf -p bake-core --features url-ffi --no-run --test rv_values --test rv_cost --test rv_random --test rv_codec || errors build-$x
  for n in values cost random codec; do e=$(exe build-$x rv_$n); [ -n "$e" ] && cp $e $W/$n-$x; done
done
each() { for x in $sides; do "$@" $x & done; wait $(jobs -p); } # one process for each side
values() { timeout 200 $W/values-$1 --nocapture > $L/values-$1.txt 2>&1; echo "values $1 exit $?"; }
each values
node $W/probes/pieces.mjs $L par head; node $W/probes/pieces.mjs $L par old | grep '^PIECES'
grep -h '^RUNONLY' $L/values-head.txt
one_random() { [ -x $W/$3-$5 ] || return; RV_BASE=$2 RV_SEEDS=1500 RV_OUT=$L/random-$5$1.rows timeout 400 $W/$3-$5 $4 --nocapture > $L/random-$5$1.txt 2>&1; echo "random$1 $5 exit $?"; }
random() { # name, first seed, program suffix
  each one_random "$1" $2 $3 "$4"
  for x in $sides; do echo "$x$1"; grep -hE '^(RANDOM|STALE|COLOR)|panicked' $L/random-$x$1.txt | head -8; done
  for p in "par head" "par old" "old head"; do set -- $1 $2 $3 $p; node $W/probes/cmp.mjs $L ${4}$1 ${5}$1; done; }
random -a 0 random
random -b 7210000 random
cost() { timeout 200 $W/cost-$1 --nocapture > $L/cost-$1.txt 2>&1; echo "cost $1 exit $?"; }
each cost; for x in $sides; do grep -h ^COST $L/cost-$x.txt | sed 's/{.*//' > $L/c-$x; done
echo "== calls, $(wc -l < $L/c-head) rows, < head > parent"; diff $L/c-head $L/c-par; echo "== calls, head and old differ in $(diff $L/c-head $L/c-old | grep -c '^<') rows"
grep -h 'run only' $L/c-head
mkdir -p $W/tmp; for x in $sides; do mkdir -p $W/c-$x; RV_WRITE=$W/c-$x timeout 60 $W/codec-$x > $L/codec-w-$x.txt 2>&1; done
codec() { RV_WRITE=$W/tmp RV_READ=$W/c-$1 timeout 60 $W/codec-$2 --nocapture > $L/codec-$1-to-$2.txt 2>&1; echo "== codec bytes of $1, reader of $2, exit $?"; grep -h CODEC $L/codec-$1-to-$2.txt; }
codec par head; codec head par; codec old head; codec head old; codec head head

T="cargo test --manifest-path $M --profile unit-perf -p bake-css -p bake-core -p bake-abi -p bake-host-android --features bake-core/url-ffi --no-fail-fast"
mutant() { mn=$1 f=$K/$2 how=$4; cp $f $L/keep-$lane.rs; perl -0pi -e "$3" $f
  if cmp -s $f $L/keep-$lane.rs; then echo "MUTANT $mn did not apply"; return; fi
  if [ "$how" = gpui ]; then s mutant-$mn $G shadow_tests; else s mutant-$mn $T --lib --test text_shadow_color --test inherited_text_shadow; fi; r=$?
  echo "MUTANT $mn $([ $r = 0 ] && echo SURVIVED || { [ $r = 99 ] && echo not run || echo noticed; }): $(grep -E '^test .*FAILED' $L/mutant-$mn.log | awk '{print $2}' | sort -u | tr '\n' ' ') $(grep -m2 '^error' $L/mutant-$mn.log | tr '\n' ' ')"; cp $L/keep-$lane.rs $f; touch $f; }
# Two lanes: each has its own target folder, and a wrong change never touches a tree that another lane builds.
painter() { lane=g; export CARGO_TARGET_DIR=$W/tg CARGO_BUILD_JOBS=3
echo "== 3. The real painter, bake-host-gpui with a stub in place of Hermes"
G="cargo test --manifest-path $M --profile unit-perf -p bake-host-gpui --lib"
MAX=900; for x in $sides; do cd $W/$x
  s gpui-build-$x $G --no-run || { errors gpui-build-$x 150; grep -cE '^error' $L/gpui-build-$x.log; [ $x = head ] && { gpui=no; break; }; }
  e=$(exe gpui-build-$x bake_host_gpui); [ -n "$e" ] && cp $e $W/gpui-$x
done; MAX=
P=scene::content::rv_tests
for x in $sides; do [ -x $W/gpui-$x ] || continue; cd $W/$x/$K/bake-host-gpui
  timeout 200 $W/gpui-$x $P::values --nocapture > $L/values-$x-gpui.txt 2>&1; echo "gpui values $x exit $?"; grep -h panicked $L/values-$x-gpui.txt
  timeout 200 $W/gpui-$x $P::rv_pictures --nocapture > $L/pictures-$x.txt 2>&1; echo "gpui pictures $x exit $?"; grep -hE '^PICTURES|panicked' $L/pictures-$x.txt
  timeout 300 $W/gpui-$x shadow > $L/gpui-shadow-$x.txt 2>&1; echo "gpui shadow tests $x exit $?"; grep -hE '^test |left:|right:' $L/gpui-shadow-$x.txt
  timeout 300 $W/gpui-$x --test-threads=2 scene:: element:: text_ backdrop > $L/gpui-near-$x.txt 2>&1; echo "gpui scene, element, text, backdrop $x exit $?"; grep -hE '^test .*FAILED|test result' $L/gpui-near-$x.txt
done
if [ -x $W/gpui-head ]; then
  node $W/probes/pieces.mjs $L par head -gpui; node $W/probes/pieces.mjs $L par old -gpui | grep '^PIECES'
  random -ga 0 gpui $P::random
  random -gb 7210000 gpui $P::random
fi
if [ -x $W/gpui-head ]; then cd $W/head; MAX=600
mutant gpui-paragraph-color bake-host-gpui/src/element/text_paint.rs 's/text_shadow, self\.color_argb\)/text_shadow, match &self.rec.content { PaintContent::Text { color_argb, .. } => *color_argb, _ => 0 })/' gpui
mutant gpui-run-without-shadow bake-host-gpui/src/scene/content.rs 's/if n\.css_computed\.is_none\(\) && matches/if false && matches/' gpui
fi
}
painter > $L/painter.out 2>&1 & painter=$!

echo "== 2. The change's own tests"
cd $W/head; s tests-head $T --lib --test text_shadow_color --test inherited_text_shadow
grep -hE 'FAILED|test result|panicked|^error' $L/tests-head.log
s abi-head cargo test --manifest-path $M --profile unit-perf -p bake-abi --lib -- --nocapture rv_abi; grep -h ^ABI $L/abi-head.log || errors abi-head
cd $W/par; s tests-par cargo test --manifest-path $M --profile unit-perf -p bake-core -p bake-abi -p bake-host-android --features bake-core/url-ffi --no-fail-fast --lib --test inherited_text_shadow -- a_new_text_color_sends_no_shadow a_shadow_without_a_color each_text_colors a_shadow_passes_on the_color_follows a_color_transition a_restored_file
grep -hE '^test |left:|right:|test result|^error' $L/tests-par.log | head -60
s abi-par cargo test --manifest-path $M --profile unit-perf -p bake-abi --lib -- --nocapture rv_abi; grep -h ^ABI $L/abi-par.log || errors abi-par

echo "== 4. Wrong changes to the shared Rust, two lanes"
wrong() { lane=$1; cp -a $W/head $W/m$1; cp -a $W/t $W/t$1; export CARGO_TARGET_DIR=$W/t$1 CARGO_BUILD_JOBS=2; cd $W/m$1; MAX=600; wrong$1; }
wrong1() {
mutant as-parent bake-css/src/effects.rs 's/(ColorSpec::CurrentColor => )Some\(1\.0\)/$1None/; s/(CurrentColorAlpha\(share\) => )Some\(\*share\)/$1None/'
mutant lightdark-share bake-css/src/effects.rs 's/if scheme == ColorScheme::Dark \{ dark \} else \{ light \}/if true { light } else { dark }/'
mutant first-share bake-css/src/effects.rs 's/self\.current\.get\(i\)/{ let _ = i; self.current.first() }/'
mutant mark-lost bake-core/src/text_extras.rs 's/Some\(share\) => write!\(out, "c\{share\}"\)/Some(_) => write!(out, "c1")/'
mutant codec-zero-layers bake-css/src/binary/fields.rs 's/layers == 0 \|\| //'
mutant keep-none-list bake-css/src/effects.rs 's/let own_colors = [^;]*;/let own_colors = false;/'
}
wrong2() {
mutant scheme-light bake-css/src/resolver/apply.rs 's/text_shadows\(r, &len, current, scheme\)/text_shadows(r, &len, current, crate::types::ColorScheme::Light)/'
mutant share-lost bake-css/src/effects.rs 's/with_alpha_share\(current, share\), \.\.layer/with_alpha_share(current, share.max(1.0)), ..layer/'
mutant own-style-only bake-core/src/text_extras.rs 's/(fn nearest_text_shadow.*?)successors\(Some\(node\), \|n\| n\.parent\.as_ref\(\)\)/$1successors(Some(node), |_| None)/s'
mutant codec-no-144 bake-css/src/binary/fields.rs 's/put!\(144, fx\.text_shadow\.current/if false { put!(144, fx.text_shadow.current/; s/(w\.optional\(share, \|w, x\| w\.f64\(\*x\)\);\n        \}\n    \}\);)/$1 }/'
mutant codec-any-count bake-css/src/binary/fields.rs 's/layers == 0 \|\| r\.u32\(\)\? as usize != layers/r.u32()? as usize > 9999/'
mutant bad-list-kept bake-css/src/effects.rs 's/let \(layer, own\) = layer\(&part, false, length, crate::colors::parse\)\?;/let Some((layer, own)) = layer(&part, false, length, crate::colors::parse) else { continue };/'
}
wrong 1 > $L/wrong1.out 2>&1 & w1=$!
wrong 2 > $L/wrong2.out 2>&1 & w2=$!
wait $w1 $w2; cat $L/wrong1.out $L/wrong2.out
wait $painter; cat $L/painter.out
echo "END $(date +%T)"
