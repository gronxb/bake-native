#!/bin/bash
# The commit's tests: all at the head, and its new ones on the product code of the parent.
set -u; T=native/rust/crates/bake-core/tests; cd $W
SH='#[derive(Clone, Copy, Debug, Default, PartialEq)] pub struct PageExtent { pub width: f32, pub height: f32, pub scrolls_sideways: bool }
trait Shim { unsafe fn page_extent(\&self) -> PageExtent; } impl Shim for MockDoc { unsafe fn page_extent(\&self) -> PageExtent { let w = (*self.root).children.iter().filter(|\&\&n| !(*n).computed.is_hidden()).filter_map(|\&n| (*n).applied.frame).map(|f| f.x + f.w).fold(0., f32::max); PageExtent { width: w, height: self.content_height(), scrolls_sideways: true } } }'
SH=$(echo "$SH" | tr '\n' ' ')
sed "s@^use bake_core::doc::PageExtent;@$SH@" head/$T/page_extent.rs > parent/$T/page_extent.rs; cp head/$T/page_root.rs head/$T/computed_overflow.rs parent/$T/
grep -q page_extent parent/$T/page_root.rs && echo "note: page_root reads the extent"
(cd parent/native/rust; for t in page_extent page_root computed_overflow; do cargo test -p bake-core --features url-ffi --test $t --no-fail-fast > $L/new-on-parent-$t.log 2>&1; echo "NEW TESTS, PARENT CODE, $t"; grep -E '^test .*FAILED|^test result|^error' -A3 $L/new-on-parent-$t.log | grep -E '^test|^error' | cut -c1-200; done) &
(cd head/native/rust; for p in "bake-core --features url-ffi" bake-abi "bake-host-android"; do n=${p%% *}; cargo test -p $p --no-fail-fast > $L/all-$n.log 2>&1; grep -E '^test result' $L/all-$n.log | awk -v n=$n '{p+=$4;f+=$6;i+=$8} END {print "ALL "n": "p" passed "f" failed "i" ignored, "NR" files"}'; grep -E '^test .*FAILED|^error' $L/all-$n.log | sort -u | head -20; done) &
wait; echo TESTS-END
