#!/bin/bash
# All tests of the crates at the head, and the new tests on the product code of the parent.
set -u; T=native/rust/crates/bake-core/tests; A=native/rust/crates/bake-host-android/src/batch; cd $W; rm -f head/$T/zz3.rs head/$T/zz4.rs parent/$T/zz3.rs parent/$T/zz4.rs
python3 - <<'P'
T='native/rust/crates/bake-core/tests/'; import shutil
SH='''#[derive(Clone, Copy, Debug, Default, PartialEq)] pub struct PageExtent { pub width: f32, pub height: f32, pub scrolls_sideways: bool }
trait Shim { unsafe fn page_extent(&self) -> PageExtent; } impl Shim for MockDoc { unsafe fn page_extent(&self) -> PageExtent { let w = (*self.root).children.iter().filter(|&&n| !(*n).computed.is_hidden()).filter_map(|&n| (*n).applied.frame).map(|f| f.x + f.w).fold(0., f32::max); PageExtent { width: w, height: self.content_height(), scrolls_sideways: true } } }
'''
for f in ['page_extent','page_hold','page_root','display_contents','computed_overflow']:
    s=open('head/'+T+f+'.rs').read()
    if 'page_extent(' in s:
        s=s.replace('use bake_core::doc::PageExtent;\n',''); a=[l for l in s.split('\n') if l.startswith('use support::')][0]; s=s.replace(a,a+'\n'+SH,1)
    open('parent/'+T+f+'.rs','w').write(s)
P
mkdir -p parent/$A/tests; cp head/$A/tests/page_end.rs parent/$A/tests/; cp head/$A/tests.rs parent/$A/
(cd parent/native/rust; for t in page_extent page_hold page_root display_contents computed_overflow; do cargo test -p bake-core --features url-ffi --test $t --no-fail-fast > $L/new-on-parent-$t.log 2>&1; echo "NEW TESTS, PARENT CODE, $t"; grep -E '^test |^error' -A3 $L/new-on-parent-$t.log | grep -E '^test |^error' | cut -c1-200; done; cargo test -p bake-host-android page_end > $L/new-on-parent-android.log 2>&1; echo "NEW TESTS, PARENT CODE, android"; grep -E '^test |^error' $L/new-on-parent-android.log | grep -v ' 0 passed; 0 failed' ) > $L/p.txt 2>&1 &
(cd head/native/rust; for p in "bake-core --features url-ffi" bake-abi bake-host-android; do n=${p%% *}; cargo test -p $p --no-fail-fast > $L/all-$n.log 2>&1; grep -E '^test result' $L/all-$n.log | awk -v n=$n '{p+=$4;f+=$6;i+=$8} END {print "ALL "n": "p" passed "f" failed "i" ignored, "NR" files"}'; grep -E '^test .*FAILED|^error' $L/all-$n.log | sort -u | head -20; done) > $L/h.txt 2>&1 &
wait; cat $L/h.txt $L/p.txt; echo TESTS-END
