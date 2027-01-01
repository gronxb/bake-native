#!/bin/bash
# All values in one job, at both commits: the page sets, the smallest pages, pages from right to left, and changes in the middle of animations.
set -u; B=native/rust/crates/bake-core; export P=$W/p OUT; cd $W; I='impl Ext for MockDoc { unsafe fn ext(\&self) -> (f32, f32, bool) {'
sed "s|^//IMPL|$I let e = self.page_extent(); (e.width, e.height, e.scrolls_sideways) } }|" p/zz3.rs > head/$B/tests/zz3.rs; sed "s|^//IMPL|$I (widest(self), self.content_height(), true) } }|" p/zz3.rs > parent/$B/tests/zz3.rs; cp p/zz4.rs head/$B/tests/
b() { s=$1; shift; (cd $W/$s/native/rust && cargo test -p bake-core --features url-ffi --test zz3 "$@" --no-run > $L/build-$s.log 2>&1) || { grep -E '^error' -A9 $L/build-$s.log | head -60; touch $W/failed; }; }
b head --test zz4 & b parent & wait; [ -e failed ] && { echo BUILD-FAILED; exit 5; }
X() { (cd $W/$1/native/rust; realpath "$(grep -oE "\(.*/$2-[0-9a-f]+\)" $L/build-$1.log | tr -d '()' | tail -1)"); }
for set in min rtl aint afrac pages old texts pages2 texts2 pages3; do for s in head parent; do SET=$set SIDE=$s "$(X $s zz3)" dump > $L/dump-$s-$set.log 2>&1; echo "$s $set exit $? $(wc -l < $OUT/core-$set-$s.tsv) rows, $(grep -c '"panic"' $OUT/core-$set-$s.tsv) panics"; done; done
N=60000 SHOW=400 timeout 900 "$(X head zz4)" --nocapture 2>&1 | cut -c1-6000 > $OUT/zz4.log; grep -E '^(REACHED|ZZ4)' $OUT/zz4.log; echo VALUES-END
