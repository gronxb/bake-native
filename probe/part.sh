set -u; set -o pipefail; W=$PWD; R=$RUNNER_TEMP; M=
build() { # side tests...
  local d=$1 t=; shift; for n in "$@"; do cp $P/$n.rs $d/native/rust/crates/bake-core/tests/; t="$t --test $n"; done
  CARGO_TARGET_DIR="$R/t-$d" cargo test $M --manifest-path $d/native/rust/Cargo.toml -p bake-core --features bake-core/url-ffi $t --no-run > "$L/build-$d.log" 2>&1 || { echo "BUILD FAILED $d"; grep -E "^error" -A14 "$L/build-$d.log" | cut -c1-240 | head -90; return 1; }; }
both() { build head "$@" & local a=$!; build parent "$@" & local b=$! r=0; wait $a || r=1; wait $b || r=1; return $r; }
bin() { find "$R/t-$1" -type f -name "$2-*" -perm -u+x ! -name '*.d' | grep -v '\.o$' | head -1; }
browser() { sudo apt-get update -qq; sudo apt-get install -y --no-install-recommends fonts-liberation > /dev/null; mkdir pw; cd pw; npm init -y > /dev/null; npm i playwright-core@1.65.1 > /dev/null 2>&1; npx playwright-core install --with-deps --only-shell chromium > "$L/chromium.log" 2>&1; export CHROME=$(find ~/.cache/ms-playwright -type f -name chrome-headless-shell | head -1) PWREQ=$PWD/node_modules/playwright-core/package.json; cd "$W"; "$CHROME" --version; }
case $1 in
ios) both rv_ios || exit 1; browser
  for d in head parent; do $(bin $d rv_ios) --nocapture | grep ^IOS | cut -c5- > $L/ios-$d.jsonl; done; node $P/ios.mjs $L | tee $L/ios.txt; grep -q ^ROWS $L/ios.txt;;
hidden) both rv_hidden || exit 1; browser
  for d in head parent; do $(bin $d rv_hidden) --nocapture | grep ^HID | cut -c5- > $L/hidden-$d.jsonl; done; node $P/hidden.mjs $L | tee $L/hidden.txt; grep -q ^ROWS $L/hidden.txt;;
seeds-*) export RV_ROOT=1; [ $1 = seeds-run3 ] || unset RV_ROOT; cp $P/seeds-${1#seeds-}.txt $P/seeds.txt; both rv_rand || exit 1; while IFS='|' read -r env one tr; do [ -n "$env" ] || continue; [ "$env" = all ] || export RV_APP=1; [ "$env" != sw ] || export RV_SWITCH=1
  RV_ONE=$one $(bin head rv_rand) --nocapture --exact one_seed | grep ^SMALL > $L/one-$env.txt; RV_REPLAY=$L/one-$env.txt $(bin parent rv_rand) --nocapture --exact replay | grep ^REPLAY > $L/one-parent-$env.txt; cut -c1-1800 $L/one-$env.txt; cut -c1-500 $L/one-parent-$env.txt
  [ -z "$tr" ] || for d in head parent; do RV_TRACE=$tr $(bin $d rv_rand) --nocapture --exact trace | grep ^TRACE > $L/trace-$d.txt; done; unset RV_APP RV_SWITCH; done < $P/seeds.txt;;
hide) both rv_hide || exit 1; for d in head parent; do $(bin $d rv_hide) --nocapture | grep ^HIDE | cut -c6- > $L/hide-$d.jsonl; done; node $P/hide.mjs $L | tee $L/hide.txt; grep -q ^ROWS $L/hide.txt;;
cost) sudo apt-get update -qq; sudo apt-get install -y -qq valgrind > /dev/null 2>&1; valgrind --version
  for d in head parent; do cp $P/rv_cost.rs $d/native/rust/crates/bake-core/tests/; (CARGO_TARGET_DIR=$R/t-$d CARGO_PROFILE_RELEASE_DEBUG=line-tables-only cargo test --release --manifest-path $d/native/rust/Cargo.toml -p bake-core --features bake-core/url-ffi --test rv_cost --no-run > $L/build-$d.log 2>&1 || { echo "BUILD FAILED $d"; grep -E "^error" -A14 $L/build-$d.log | cut -c1-240 | head -60; touch $L/build-failed; }) & done; wait; [ ! -e $L/build-failed ] || exit 1
  : > $L/cost.txt; while read -r c; do for d in head parent; do (o=$L/cg-$d-$(echo "$c" | tr ' |' '__'); RV_COST="$c" valgrind --tool=callgrind --collect-atstart=no "--toggle-collect=rv_measured" --callgrind-out-file=$o.out $(bin $d rv_cost) --exact rv_cost --test-threads=1 > $o.log 2>&1; echo "$c;$d;$(grep -oE 'Collected : [0-9]+' $o.log | grep -oE '[0-9]+')" >> $L/cost.txt; rm -f $o.out) & done; wait; done < $P/cost-rows.txt
  sort $L/cost.txt | awk -F';' '{v[$1";"$2]=$3;k[$1]=1} END{for(c in k){h=v[c";head"];p=v[c";parent"];printf "COST %-40s parent %12.0f here %12.0f  %+.2f %%\n",c,p/20,h/20,p?100*(h-p)/p:0}}' | sort | tee $L/cost-table.txt; grep -q COST $L/cost-table.txt;;
cost3) sudo apt-get update -qq; sudo apt-get install -y -qq valgrind > /dev/null 2>&1; valgrind --version
  cp -r parent walk; python3 - <<'PY'
p='walk/native/rust/crates/bake-core/src/doc/commit.rs'; s=open(p).read(); a='        if self.labels_dirty {\n            self.labels_dirty = false;'; assert s.count(a)==1
open(p,'w').write(s.replace(a,'        if true {\n            self.labels_dirty = false;'))
PY
  cp -r walk work; python3 - <<'PY'
p='work/native/rust/crates/bake-core/src/doc/names.rs'; s=open(p).read(); a='            if named_by_another(&*n) {\n                mark_dirty(n, DIRTY_A11Y);'; assert s.count(a)==1
open(p,'w').write(s.replace(a,'            for i in 0..16u32 { std::hint::black_box(i); }\n'+a))
PY
  git -C walk diff | cat; git -C work diff | cat; S="parent head old walk work"; git -C old rev-parse HEAD
  for d in $S; do cp $P/rv_cost.rs $d/native/rust/crates/bake-core/tests/; (CARGO_TARGET_DIR=$R/t-$d CARGO_PROFILE_RELEASE_STRIP=false CARGO_PROFILE_RELEASE_DEBUG=line-tables-only cargo test --release --manifest-path $d/native/rust/Cargo.toml -p bake-core --features bake-core/url-ffi --test rv_cost --no-run > $L/build-$d.log 2>&1 || { echo "BUILD FAILED $d"; grep -E "^error" -A14 $L/build-$d.log | cut -c1-240 | head -60; touch $L/build-failed; }) & done; wait; [ ! -e $L/build-failed ] || exit 1
  for d in $S; do echo "$d rv_measured symbols: $(nm $(bin $d rv_cost) | grep -c ' rv_measured$')"; done
  : > $L/cost.txt; while read -r c; do for k in 1 2 3 4 5; do for d in parent again head old walk work; do (e=$d; [ $d = again ] && e=parent; o=$L/cg-$k-$d-$(echo "$c" | tr ' |' '__'); RV_COST="$c" valgrind --tool=callgrind --collect-atstart=no "--toggle-collect=rv_measured" --callgrind-out-file=$o.out $(bin $e rv_cost) --nocapture --exact rv_cost --test-threads=1 > $o.log 2>&1; echo "$c;$d;$(grep -oE 'Collected : [0-9]+' $o.log | grep -oE '[0-9]+');$(grep -oE 'CALLS [0-9]+' $o.log | grep -oE '[0-9]+')" >> $L/cost.txt; case "$k$c" in "1press on and off|1000|plain|0|10"|"1press on and off|100|plain|0|10") callgrind_annotate --threshold=99 $o.out 2>/dev/null | head -60 | cut -c1-200 > $L/ann-$d-$(echo "$c" | tr " |" "__").txt;; esac; rm -f $o.out) & done; wait; done; done < $P/cost2-rows.txt
  node $P/cost3.mjs $L/cost.txt | tee $L/cost-table.txt; r=${PIPESTATUS[0]}
  for f in $L/ann-parent-*.txt $L/ann-old-*.txt; do echo "== ${f##*/}"; grep -E "^ *[0-9,]+ \(" $f | head -14; done; exit $r;;
why) both rv_rand || exit 1; node $P/why.mjs "$(bin head rv_rand)" "$(bin parent rv_rand)" | tee $L/why.txt; grep -q ^CASE $L/why.txt;;
turn) both rv_rand || exit 1; export RV_APP=1; for d in head parent; do $(bin $d rv_rand) --nocapture --exact turn_made > $L/made-$d.txt 2>&1 || echo "FAILED $d"; RV_ROWS=$(cat $P/turn-rows.txt) RV_FROM=0 RV_ROUNDS=3000 $(bin $d rv_rand) --nocapture --exact turn_random > $L/turn-$d.txt 2>&1 || echo "FAILED $d"; RV_FROM=0 RV_ROUNDS=10000 $(bin $d rv_rand) --nocapture --exact rv_rand > $L/count-$d.txt 2>&1 || echo "FAILED $d"; done
  for d in head parent; do echo "== $d"; grep -hE "^MADE |^TURN " $L/made-$d.txt $L/turn-$d.txt; grep -h "^RAND" $L/count-$d.txt | grep -oE '"out of a line[^"]*": [0-9]+'; for k in MADEBAD TURNBAD TURNPANIC; do echo "$k $(cat $L/made-$d.txt $L/turn-$d.txt | grep -c "^$k")"; grep -h "^$k" $L/made-$d.txt $L/turn-$d.txt | head -12 | cut -c1-600; done; done | tee $L/turn.txt; grep -q "^MADE " $L/turn.txt && grep -q "^TURN " $L/turn.txt && ! grep -q FAILED $L/turn.txt;;
strip) cp $P/rv_cost.rs head/native/rust/crates/bake-core/tests/; for s in true false; do (CARGO_TARGET_DIR=$R/t-$s CARGO_PROFILE_RELEASE_STRIP=$s CARGO_PROFILE_RELEASE_DEBUG=line-tables-only cargo test --release --manifest-path head/native/rust/Cargo.toml -p bake-core --features bake-core/url-ffi --test rv_cost --no-run > $L/build-$s.log 2>&1 || tail -20 $L/build-$s.log) & done; wait
  for s in true false; do b=$(bin $s rv_cost); objcopy -O binary --only-section=.text $b $L/text-$s; echo "STRIP strip=$s .text $(stat -c %s $L/text-$s) bytes sha256 $(sha256sum $L/text-$s | cut -c1-64) symbols $(nm $b 2>/dev/null | wc -l)"; rm $L/text-$s; done | tee $L/strip.txt; [ $(grep -c "^STRIP" $L/strip.txt) = 2 ];;
extra) both rv_rand || exit 1; for d in head parent; do for k in 0 1; do (RV_APP=1 RV_CALLS=$R/calls-$d-$k.txt RV_LINES=$L/lines-$d-$k.txt RV_FROM=$((k*5000)) RV_ROUNDS=5000 $(bin $d rv_rand) --nocapture --exact rv_rand > $L/rand-$d-$k.log 2>&1) & done; done; wait; wc -l $R/calls-*; grep -h "^RAND" $L/rand-*.log | cut -c1-900; node $P/extra.mjs "$(bin head rv_rand)" "$(bin parent rv_rand)" $R | tee $L/extra.txt; grep -q ^TOTAL $L/extra.txt;;
visual) cp -r head nofix; python3 - <<'PY'
p='nofix/native/rust/crates/bake-core/src/doc/inline_text.rs'; s=open(p).read(); a='n.text_outside_children()'; assert s.count(a)==1
open(p,'w').write(s.replace(a,'n.text.as_deref()'))
PY
  git -C nofix diff | cat; both rv_rand || exit 1; build nofix rv_rand || exit 1
  for k in 0 1; do for d in head parent nofix plant plantnofix; do case $d in plant) b=head; pl=1;; plantnofix) b=nofix; pl=1;; *) b=$d; pl=;; esac; (export RV_APP=1 RV_CALLS=$R/calls-$d-$k.txt RV_FROM=$((k*5000)) RV_ROUNDS=5000; [ -z "$pl" ] || export RV_PLANT=1; case $d in head|parent) export RV_WORDS=$R/words-$d-$k.txt;; esac; $(bin $b rv_rand) --nocapture --exact rv_rand > $L/rand-$d-$k.log 2>&1 || echo "FAILED $d $k" | tee -a $L/failed) & done; wait; done; [ ! -e $L/failed ] || exit 1
  wc -l $R/calls-* $R/words-*; node $P/extra.mjs "$(bin head rv_rand)" "$(bin parent rv_rand)" $R > $L/extra.txt; grep -E "^TOTAL|calls .*pages" $L/extra.txt; node $P/visual.mjs $R | tee $L/visual.txt;;
small) both rv_desc rv_field || exit 1; browser
  for d in head parent; do $(bin $d rv_desc) --nocapture | grep ^DESC > $L/desc-$d.txt; $(bin $d rv_field) --nocapture | grep ^FIELD > $L/field-$d.txt; done; node $P/desc.mjs > $L/chromium.txt || exit 1
  for f in desc-head desc-parent; do echo "== $f"; cat $L/$f.txt; done; echo "== Chromium"; grep -v ^FIELD $L/chromium.txt; wc -l $L/field-*.txt;;
memory) export RUSTC_BOOTSTRAP=1 RUSTFLAGS=-Zsanitizer=address ASAN_OPTIONS=detect_leaks=0; M="--target x86_64-unknown-linux-gnu"
  both rv_freed rv_rand || exit 1; build old rv_freed || exit 1
  for d in head parent old; do b=$(bin $d rv_freed); for t in $($b --list | sed -n 's/: test$//p'); do $b --nocapture --exact $t > $L/freed-$d-$t.log 2>&1; echo "freed $d $t exit $?: $(grep -cE 'no fault' $L/freed-$d-$t.log) of 3; $(grep -E 'SUMMARY|panicked|only names wait' $L/freed-$d-$t.log | sort | uniq -c | tr '\n' ';' | cut -c1-260)"; done; done
  for d in head parent; do for a in "" 1; do (if [ -n "$a" ]; then export RV_APP=1; fi; RV_FROM=900000 RV_ROUNDS=3000 timeout 2400 $(bin $d rv_rand) --nocapture --exact rv_rand > $L/asan-$d-app$a.log 2>&1; echo "asan random $d app=$a exit $?: $(grep -E 'ERROR: Addr|SUMMARY|^RAND' $L/asan-$d-app$a.log | cut -c1-600)") & done; done; wait;;
rand-*) both rv_rand || exit 1; k=${1##*-}; mode=${1#rand-}; mode=${mode%-*}; [ $mode = all ] || export RV_APP=1; [ $mode != sw ] || export RV_SWITCH=1
  for d in head parent; do for h in 0 1; do (RV_SHRINK=$([ $d = head ] && echo 250 || echo 0) RV_LINES=$L/lines-$d-$h.txt RV_FROM=$((k*10000+h*5000)) RV_ROUNDS=5000 timeout 3000 $(bin $d rv_rand) --nocapture --exact rv_rand > $L/rand-$d-$h.log 2>&1; echo "$d $h exit $?") & done; done; wait
  cat $L/rand-head-?.log | grep ^SMALL > $L/small.txt; RV_REPLAY=$L/small.txt $(bin parent rv_rand) --nocapture --exact replay | grep ^REPLAY > $L/replay-parent.txt
  grep -h ^RAND $L/rand-*.log; echo "minimal inputs $(wc -l < $L/small.txt), parent right $(grep -c ' RIGHT:' $L/replay-parent.txt)"; node $P/join.mjs $L | tee $L/join.txt; gzip $L/lines-*;;
pages-*) g=${1#pages-}; unset CARGO_PROFILE_DEV_DEBUG; both rv_pages || exit 1; browser
  case $g in x141) node $P/gen.mjs 1800 20270141 $g.json;; n1) node $P/gen.mjs 1800 20290111 $g.json;; n3) node $P/gen3.mjs 1600 20290313 $g.json;; esac; sha256sum $g.json
  n=$(node -p "JSON.parse(require('fs').readFileSync('$g.json')).pages.length"); for i in 0 1 2 3; do PART=$((n*i/4))-$((n*(i+1)/4)) node $P/chrome.mjs $g.json web-$i.gz & done; wait
  node -e 'const f=require("fs"),z=require("zlib"),q=[0,1,2,3].map(i=>JSON.parse(z.gunzipSync(f.readFileSync(`web-${i}.gz`)))),rows=q.flatMap(x=>x.rows);if(rows.length!=process.argv[2])throw "rows "+rows.length;f.writeFileSync(process.argv[1],z.gzipSync(JSON.stringify({version:q[0].version,rows})))' $L/expected-$g.json.gz $n || exit 1
  for d in head parent; do (RV_IN=$W/$g.json RV_OUT=$W/$d.jsonl $(bin $d rv_pages) --nocapture > $L/pages-$d.log 2>&1; echo "pages $d exit $?") & done; wait
  o=; [ $g != x141 ] || o=$P/rows-old.txt; LUCK=$L/luck.txt node --max-old-space-size=6000 $P/verdict.mjs $g $g.json $L/expected-$g.json.gz parent.jsonl head.jsonl $o > $L/verdict.txt; cut -c1-420 $L/verdict.txt
  echo "=== control, sides exchanged"; node --max-old-space-size=6000 $P/verdict.mjs $g $g.json $L/expected-$g.json.gz head.jsonl parent.jsonl | grep -E "VERDICT|FAULT" | cut -c1-200; for d in head parent; do gzip -c $d.jsonl > $L/$d.jsonl.gz; done; grep -q VERDICT $L/verdict.txt;;
esac
