#!/bin/zsh
# compare.sh <repository> <name>: what the core of <repository> answers for g1-g4, written to ../native/g*.<name>.{nowin,win}.json.
# Needs the Hermes artifacts of the repository. Copies zz_compare.rs into the bake-jsi tests and removes it after.
set -e; H=${0:A:h}; R=${1:A}; N=$2; J=$R/native/rust/crates/bake-jsi; T=$(mktemp -d)
trap 'rm -rf $T; [ -n "$COPIED" ] && rm -f $J/tests/zz_compare.rs' EXIT
if [ -z "$BIN" ]; then cp $H/zz_compare.rs $J/tests/; COPIED=1
 BIN=$(cd $R/native/rust && cargo test -p bake-jsi --test zz_compare --no-run --message-format=json | node -e 'for(const l of require("fs").readFileSync(0,"utf8").split("\n"))if(l.includes("zz_compare")&&l.startsWith("{")){const e=JSON.parse(l).executable;if(e)console.log(e)}'); fi
cd $J
for a in "g1 1" "g2 1" "g3 2" "g4 2.625"; do set -- ${=a}
 node -e 'const f=require("fs");f.writeFileSync(process.argv[2],JSON.parse(f.readFileSync(process.argv[1])).map(t=>JSON.stringify(t)).join("\u0001"))' $H/../data/$1.json $T/$1
 for w in nowin win; do on=(); [ $w = win ] && on=(CMP_WIN=1 CMP_ORIGIN=1)
  env CMP_IN=$T/$1 CMP_JS=$H/driver.js CMP_DPR=$2 CMP_OUT=$H/../native/$1.$N.$w.json $on $BIN compare > $T/log || { cat $T/log; exit 1; }; done; done
