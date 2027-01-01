#!/bin/bash
# In the job: $W/head, $W/parent, $W/mut are checkouts, $W/p the probe files.
set -u; B=native/rust/crates/bake-core; export R1723=$W/p
exe() { p=$(sed -n "s/.*Executable.*(\(.*\/$2-[0-9a-f]*\)).*/\1/p" $L/build-$1.log | head -1); case $p in /*) ;; *) p=$W/$1/native/rust/$p;; esac; test -x "$p" || echo "NO BINARY $1 $2 $p" >&2; echo "$p"; }
one() { s=$1; a="--test page_root"; f="-p bake-core --features url-ffi"; [ $s != mut ] && a="$a --test zz1723"; [ $s = mut ] && a="$a --lib" && f="-p bake-core -p bake-abi --features bake-core/url-ffi"
 (cd $W/$s/native/rust; CARGO_TARGET_DIR=$W/$s/native/rust/target cargo test $f $a --no-run) > $L/build-$s.log 2>&1; echo "== build $s exit $?"; grep -E '^error' -A9 $L/build-$s.log | head -40; }
[ -n "${MUTANTS:-}" ] && one mut &
side() { s=$1; cd $W/$s/$B; echo "== dump $s"; SIDE=$s $(exe $s zz1723) --nocapture 2>&1 | tail -16; echo "== author tests of the head, product code $s"; $(exe $s page_root) 2>&1 | grep -vE '^$|backtrace' | cut -c1-240 | head -120; }
side head > $L/side-head.log 2>&1 & side parent > $L/side-parent.log 2>&1 & wait; cat $L/side-head.log $L/side-parent.log
wait; cp $W/p/core-*.tsv $L/
if [ -z "${MUTANTS:-}" ]; then echo RUN-END; exit 0; fi
echo "== mutants"; cd $W/mut/$B; P=$(exe mut page_root) C=$(exe mut bake_core) A=$(exe mut bake_abi); export P C A
mu() { m=$1; f() { grep -E '^test .*FAILED|^test result' | sed 's/^test //;s/ \.\.\. FAILED//' | cut -c1-90 | tr '\n' ' '; }; echo "MUTANT $m: page_root [$(MUT=$m $P 2>&1 | f)] unit [$(MUT=$m $C 2>&1 | f)] abi [$(MUT=$m $A 2>&1 | f)]"; }; export -f mu
seq 0 28 | xargs -P 4 -I{} bash -c 'mu {}' | sort -t' ' -k2 -n | tee $L/mutants.log
echo RUN-END
