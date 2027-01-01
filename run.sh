#!/bin/bash
# In the job: $W/head, $W/parent, $W/mut are checkouts, $W/p the probe files.
set -u; B=native/rust/crates/bake-core; export R1723=$W/p
for s in head parent mut; do git -C $W/$s rev-parse HEAD 'HEAD^{tree}'; done
python3 $W/p/mutate.py $W/mut || exit 4
cp $W/p/zz1723.rs $W/head/$B/tests/; S='trait Shim { fn page_ends_sideways(\&self) -> bool { false } } impl Shim for MockDoc {}'
sed "s|^//SHIM|$S|" $W/p/zz1723.rs > $W/parent/$B/tests/zz1723.rs
( cat $W/head/$B/tests/page_root.rs; echo "${S//\\/}" ) > $W/parent/$B/tests/page_root.rs
bld() { (cd $W/$1/native/rust; shift; CARGO_TARGET_DIR=$W/t cargo test "$@" --no-run) 2>&1; }
exe() { sed -n "s/.*(\(.*\/$2-[0-9a-f]*\)).*/\1/p" $L/build-$1.log | head -1; }
for s in head parent mut; do a="--test page_root --lib"; f="-p bake-core --features url-ffi"; [ $s != mut ] && a="$a --test zz1723"; [ $s = mut ] && f="-p bake-core -p bake-abi --features bake-core/url-ffi"
 CARGO_TARGET_DIR=$W/t-$s; export CARGO_TARGET_DIR; (cd $W/$s/native/rust; cargo test $f $a --no-run) > $L/build-$s.log 2>&1; echo "== build $s exit $?"; grep -E '^error' -A9 $L/build-$s.log | head -40; done
for s in head parent; do cd $W/$s/$B; echo "== dump $s"; SIDE=$s $(cd $W/$s/native/rust; exe $s zz1723) --nocapture 2>&1 | tail -16; echo "== author tests of the head, product code $s"; $(exe $s page_root) 2>&1 | grep -vE '^$|backtrace' | cut -c1-240 | head -120; done
cp $W/p/core-*.tsv $L/
echo "== mutants"; cd $W/mut/$B; P=$(exe mut page_root) C=$(exe mut bake_core) A=$(exe mut bake_abi); export P C A
for m in $(seq 0 28); do o=$(MUT=$m $P 2>&1 | grep -E '^test .*FAILED' | sed 's/^test //;s/ \.\.\. FAILED//' | tr '\n' ' '); u=$(MUT=$m $C page 2>&1 | grep -E '^test .*FAILED|^test result' | cut -c1-90 | tr '\n' ' '); b=$(MUT=$m $A 2>&1 | grep -E '^test .*FAILED|^test result' | cut -c1-90 | tr '\n' ' '); echo "MUTANT $m: page_root [$o] unit [$u] abi [$b]"; done | tee $L/mutants.log
echo "== whole bake-core and bake-abi, head"; rm $W/head/$B/tests/zz1723.rs; cd $W/head/native/rust; export CARGO_TARGET_DIR=$W/t-head; cargo test -p bake-core -p bake-abi -p bake-host-android --features bake-core/url-ffi --no-fail-fast > $L/suite.log 2>&1; echo "suite exit $?"
grep -E '^test result' $L/suite.log | awk '{p+=$4;f+=$6;i+=$8} END {print "passed",p,"failed",f,"ignored",i,"binaries",NR}'; grep -E '^test .*FAILED|^error' $L/suite.log | head; echo RUN-END
