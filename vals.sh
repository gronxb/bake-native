#!/bin/bash
# The values of every page set at both commits, and changes in the middle of animations at both.
set -u; B=native/rust/crates/bake-core; export P=$W/p OUT; cd $W; I='impl Ext for MockDoc { unsafe fn ext(\&self) -> (f32, f32, bool) {'
sed "s|^//IMPL|$I let e = self.page_extent(); (e.width, e.height, e.scrolls_sideways) } }|" p/zz3.rs > head/$B/tests/zz3.rs; sed "s|^//IMPL|$I (widest(self), self.content_height(), true) } }|" p/zz3.rs > parent/$B/tests/zz3.rs
sed "s|^//IMPL|$I let e = self.page_extent(); (e.width, e.height, e.scrolls_sideways) } }|" p/zz4.rs > head/$B/tests/zz4.rs; sed "s|^//IMPL|$I (0., self.content_height(), true) } }|" p/zz4.rs > parent/$B/tests/zz4.rs
b() { s=$1; (cd $W/$s/native/rust && cargo test -p bake-core --features url-ffi --test zz3 --test zz4 --no-run > $L/build-$s.log 2>&1) || { grep -E '^error' -A9 $L/build-$s.log | head -60; touch $W/failed; }; }
b head & b parent & wait; [ -e failed ] && { echo BUILD-FAILED; exit 5; }
X() { (cd $W/$1/native/rust; realpath "$(grep -oE "\(.*/$2-[0-9a-f]+\)" $L/build-$1.log | tr -d '()' | tail -1)"); }
for set in ${SETS:-fixed rtl4 root move lock any}; do for s in head parent; do SET=$set SIDE=$s "$(X $s zz3)" dump > $L/dump-$s-$set.log 2>&1; echo "$s $set exit $? $(wc -l < $OUT/core-$set-$s.tsv) rows, $(grep -c '"panic"' $OUT/core-$set-$s.tsv) panics"; done; done
for s in head parent; do N=40000 SHOW=400 timeout 900 "$(X $s zz4)" --nocapture 2>&1 | cut -c1-6000 > $OUT/zz4-$s.log; echo $s; grep -E '^(REACHED|ZZ4)' $OUT/zz4-$s.log; done; echo VALUES-END
