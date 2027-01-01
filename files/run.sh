#!/bin/bash
# run.sh <workspace>: head/ and par/ are the two commits.
set -u
R=$1 L=$1/logs; mkdir -p $L $R/bin; cd $R || exit 9
export CARGO_INCREMENTAL=0 CARGO_PROFILE_DEV_DEBUG=0 CARGO_PROFILE_TEST_DEBUG=0 CARGO_TERM_COLOR=never NO_COLOR=1
K=native/rust/crates/bake-core; NAME=a_new_parent_at_the_address_of_an_old_one_starts_without_a_past
say() { echo "$(date +%T) $*" | tee -a $L/summary.txt; }
for s in head:$HEAD_SHA par:$PAR_SHA; do d=${s%%:*}; [ "$(git -C $d rev-parse HEAD)" = "${s#*:}" ] || { say "wrong commit $d"; exit 9; }; say "$d $(git -C $d rev-parse HEAD 'HEAD^{tree}' | tr '\n' ' ') changed $(git -C $d status --short | wc -l)"; done
say "files between them: $(git -C head diff --stat HEAD HEAD 2>/dev/null; diff -rq head/native par/native | tr '\n' ';')"
T=head/$K/tests P=par/$K/tests
edit() { # edit <from> <to> <perl>: the edit must change the file
  perl -0pe "$3" "$1" > "$2"; cmp -s "$1" "$2" && { say "edit of $2 changed nothing"; exit 9; }; diff "$1" "$2" > $L/edit-$(echo "$2" | cut -d/ -f1)-$(basename "$2").diff; }
CNT='s/(        assert!\(came_back > 0)/        println!("CAME {came_back} of 200");\n$1/'
edit $T/address_reuse.rs $T/acc_count.rs "$CNT"
edit $T/acc_count.rs $T/acc_system.rs 's/if layout == NODE && ptr == WANTED.get\(\)/if layout == NODE && ptr == WANTED.get() && ptr.is_null()/'
edit $T/acc_count.rs $T/acc_never.rs 's/KEPT\.set\(ptr\);/let _ = ptr;/'
edit $P/position_selectors.rs $P/acc_count.rs "$CNT"
# the include_str! page of position_selectors stays beside the copy, the same folder
build() { # build <side> <tag> <tests...>
  s=$1 t=$2; shift 2; a=; for n in "$@"; do a="$a --test $n"; done; b=$(date +%s)
  ( cd $s && CARGO_TARGET_DIR=$R/t-$s cargo test --manifest-path native/rust/Cargo.toml --profile unit-perf -p bake-core --features url-ffi $a --no-run ) > $L/build-$s-$t.log 2>&1; r=$?
  say "build $s $t exit $r $(( $(date +%s)-b ))s"; [ $r = 0 ] || { tail -30 $L/build-$s-$t.log; touch $R/bad; return; }
  for n in "$@"; do x=$(grep -oE "\([^)]*/$n-[0-9a-f]+\)" $L/build-$s-$t.log | tail -1 | tr -d '()'); case $x in /*) ;; *) x=$R/$s/$x;; esac; cp $x $R/bin/$s-$t-$n || touch $R/bad; done; }
build head fix address_reuse position_selectors acc_count acc_system acc_never & build par fix position_selectors acc_count & wait
[ -e $R/bad ] && exit 8
for s in head par; do f=$s/$K/src/doc/tree.rs; cp $f $R/tree-$s.rs; edit $R/tree-$s.rs $f 's/self\.child_changes\.forget\(node\);/if false { self.child_changes.forget(node); }/'; say "$s product change: $(git -C $s diff --numstat -- native/rust/crates/bake-core/src | tr '\n\t' '  ')"; done
build head nofix address_reuse acc_count acc_system acc_never & build par nofix position_selectors acc_count & wait
[ -e $R/bad ] && exit 8
one() { o=$1/runs/$2-$3.txt; shift 1; b=$1; i=$2; shift 2; timeout 120 "$W/bin/$b" "$@" --nocapture > $o 2>&1; echo "$b $i $?" ; }
export -f one; export W=$R; mkdir -p $L/runs
many() { # many <label> <binary> <times> <args...>: how many fail, how often the address came back, why
  l=$1 b=$2 n=$3; shift 3; rm -f $L/runs/*; t=$(date +%s%N)
  seq $n | xargs -P4 -I{} bash -c 'one "$@"' _ $L $b {} "$@" > $L/$l.exits; ms=$(( ($(date +%s%N)-t)/1000000 ))
  say "RUNS $l: $(wc -l < $L/$l.exits) runs, $(awk '$3!=0' $L/$l.exits | wc -l) failed, ${ms} ms for all (4 at once)"
  say "  results: $(cat $L/runs/* | grep -E '^test result' | sed 's/; finished.*//' | sort | uniq -c | tr '\n' '|')"
  say "  came back: $(cat $L/runs/* | grep -oE 'CAME [0-9]+ of 200' | sort | uniq -c | sort -rn | head -12 | tr '\n' '|')"
  say "  panics: $(cat $L/runs/* | grep -A3 'panicked at' | grep -vE 'panicked at|^--|note:' | sed 's/^ *//' | sort | uniq -c | tr '\n' '|' | cut -c1-400)"
  cp $L/runs/$b-1.txt $L/$l.first.txt; }
time_of() { l=$1 b=$2; shift 2; for i in $(seq $TIMES); do t=$(date +%s%N); $R/bin/$b "$@" > /dev/null 2>&1; echo $(( ($(date +%s%N)-t)/10000 )); done | sort -n > $L/time-$l.txt; say "TIME $l: median $(sed -n $((TIMES/2+1))p $L/time-$l.txt | awk '{print $1/100}') ms, least $(head -1 $L/time-$l.txt | awk '{print $1/100}'), most $(tail -1 $L/time-$l.txt | awk '{print $1/100}') of $TIMES, one at a time"; }
t=$(date +%s%N); timeout 300 $R/bin/par-fix-acc_count > $L/whole.txt 2>&1; ms=$(( ($(date +%s%N)-t)/1000000 )); N=200; [ $ms -gt 7000 ] && N=$(( 1400000/ms )); [ $N -lt 5 ] && N=5
say "one whole program of the parent: $ms ms, so it runs $N times"
$R/bin/par-fix-position_selectors --list | grep ': test' | sort > $L/names-par.txt
{ $R/bin/head-fix-position_selectors --list; $R/bin/head-fix-address_reuse --list; } | grep ': test' | sort > $L/names-head.txt
say "names parent $(wc -l < $L/names-par.txt), head $(wc -l < $L/names-head.txt), different: $(diff $L/names-par.txt $L/names-head.txt | grep -c '^[<>]')"
many head-program head-fix-address_reuse 200
many head-count head-fix-acc_count 200
many par-one-test par-fix-position_selectors 200 --exact $NAME
many par-count par-fix-acc_count 200 --exact $NAME
many head-others head-fix-position_selectors $N
many par-program par-fix-acc_count $N
many head-system head-fix-acc_system 200
many head-never head-fix-acc_never 20
many nofix-head head-nofix-address_reuse 20
many nofix-par par-nofix-position_selectors 20 --exact $NAME
many nofix-head-system head-nofix-acc_system 20
many nofix-head-never head-nofix-acc_never 20
TIMES=21
time_of head-program head-fix-address_reuse
time_of par-one-test par-fix-position_selectors --exact $NAME
TIMES=5
time_of head-others head-fix-position_selectors
time_of par-program par-fix-position_selectors
rm -rf $L/runs
