#!/bin/bash
# In the job: $W/head, $W/parent, $W/mut are checkouts, $W/p the probe files.
set -u; B=native/rust/crates/bake-core; export R1723=$W/p
for s in head parent mut; do git -C $W/$s rev-parse HEAD 'HEAD^{tree}'; done
python3 $W/p/mutate.py $W/mut || exit 4
cp $W/p/zz1723.rs $W/head/$B/tests/; S='trait Shim { fn page_ends_sideways(\&self) -> bool { false } } impl Shim for MockDoc {}'
sed "s|^//SHIM|$S|" $W/p/zz1723.rs > $W/parent/$B/tests/zz1723.rs
( cat $W/head/$B/tests/page_root.rs; echo "${S//\\/}" ) > $W/parent/$B/tests/page_root.rs
exe() { p=$(sed -n "s/.*Executable.*(\(.*\/$2-[0-9a-f]*\)).*/\1/p" $L/build-$1.log | head -1); case $p in /*) ;; *) p=$W/$1/native/rust/$p;; esac; test -x "$p" || echo "NO BINARY $1 $2 $p" >&2; echo "$p"; }
one() { s=$1; a="--test page_root"; f="-p bake-core --features url-ffi"; [ $s != mut ] && a="$a --test zz1723"; [ $s = mut ] && a="$a --lib" && f="-p bake-core -p bake-abi --features bake-core/url-ffi"
 (cd $W/$s/native/rust; CARGO_TARGET_DIR=$W/$s/native/rust/target cargo test $f $a --no-run) > $L/build-$s.log 2>&1; echo "== build $s exit $?"; grep -E '^error' -A9 $L/build-$s.log | head -40; }
one head & one parent & wait
grep -lE "^error" $L/build-head.log $L/build-parent.log && { echo BUILD-FAILED; exit 5; }
for s in head parent; do cd $W/$s/$B; echo "== point 5, $s"; SIDE=$s $(exe $s zz1723) point5 --nocapture 2>&1 | grep P5; done | tee $L/p5.log
