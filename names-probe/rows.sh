#!/usr/bin/env bash
# rows.sh <folder with `par` and `head`> <this folder> <set>...: the pages of each set on both commits against Chromium. A crash of main is a row of its own; a crash of the change is red.
set -u; V=${1:?} H=${2:?}; shift 2; bad=0; export RUST_MIN_STACK=268435456 RUST_BACKTRACE=1; cd "$V"
for t in par head; do cp "$H/rv_pages.rs" "$V/$t/native/rust/crates/bake-core/tests/"; (cd "$t/native/rust"; cargo test --locked -p bake-core --features url-ffi --test rv_pages --no-run > "$V/b-$t.txt" 2>&1; echo $? > "$V/b-$t.exit") & done; wait
for t in par head; do [ "$(cat b-$t.exit)" = 0 ] || { echo "::error::no program of $t"; tail -40 b-$t.txt; exit 1; }; done
declare -A MAKE=([x141]="gen.mjs 1800 20270141" [g3]="gen3.mjs 1600 20271313" [g4]="gen4.mjs 900 20280101" [g5]="gen5.mjs 700 20280202")
one() { rc=0; (cd "$1/native/rust"; RV_IN="$V/$2.json" RV_OUT="$V/$1-$2.jsonl" cargo test --locked -p bake-core --features url-ffi --test rv_pages > "$V/$1-$2.txt" 2>&1) || rc=$?; echo $rc > "$1-$2.exit"; }
for s in "$@"; do node "$H/"${MAKE[$s]} $s.json; cp $s.json all-$s.json; : > crashed-$s.txt
  while :; do one par $s & one head $s & wait
    [ "$(cat head-$s.exit)" = 0 ] || { echo "::error::the change stops in $s after $(wc -l < head-$s.jsonl) pages"; tail -30 head-$s.txt; exit 1; }
    [ "$(cat par-$s.exit)" = 0 ] && break
    # Main stopped: its page is written down and taken out for both, and the set runs again.
    node -e 'const fs=require("fs"),[,f,at,log]=process.argv,g=JSON.parse(fs.readFileSync(f)),[p]=g.pages.splice(+at,1);fs.writeFileSync(f,JSON.stringify(g));fs.appendFileSync(log,p.id+"\n");console.log("MAIN STOPS at page",p.id,JSON.stringify(p).slice(0,900))' $s.json "$(wc -l < par-$s.jsonl)" crashed-$s.txt; grep -a 'signal\|panicked' par-$s.txt | tail -2
    [ "$(wc -l < crashed-$s.txt)" -lt 60 ] || { echo "::error::main stopped on 60 pages"; exit 1; }; done
  [ "$(wc -l < par-$s.jsonl)" = "$(wc -l < head-$s.jsonl)" ] || { echo "::error::not the same number of pages"; exit 1; }
  rc=0; node --max-old-space-size=6000 "$H/verdict.mjs" $s $s.json "$H/expected-$s.json.gz" par-$s.jsonl head-$s.jsonl $([ $s = x141 ] && echo "$H/rows-old.txt") > v-$s.txt || rc=$?; cut -c1-500 v-$s.txt; echo "== $s: verdict exit $rc, pages compared $(wc -l < head-$s.jsonl), main stopped on $(wc -l < crashed-$s.txt)"; [ $rc = 0 ] || bad=1; grep -q "^VERDICT $s" v-$s.txt || { echo "::error::no verdict of $s"; bad=1; }; done; exit $bad
