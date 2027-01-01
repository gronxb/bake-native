#!/bin/bash
# In the job: $W/head and $W/parent are checkouts, $W/p the probe files, $L the logs, $OUT the values.
set -u; B=native/rust/crates/bake-core; export P=$W/p OUT
HI='impl Ext for MockDoc { unsafe fn ext(\&self) -> (f32, f32, bool) { let e = self.page_extent(); (e.width, e.height, e.scrolls_sideways) } }'
PI='impl Ext for MockDoc { unsafe fn ext(\&self) -> (f32, f32, bool) { (widest(self), self.content_height(), true) } }'
sed "s|^//IMPL|$HI|" p/zz3.rs > head/$B/tests/zz3.rs; sed "s|^//IMPL|$PI|" p/zz3.rs > parent/$B/tests/zz3.rs
b() { (cd $W/$1/native/rust && cargo test -p bake-core --features url-ffi --test zz3 --no-run > $L/build-$1.log 2>&1); }
b head & h=$!; b parent & q=$!; r=0; wait $h || r=1; wait $q || r=1; for s in head parent; do grep -E '^error' -A9 $L/build-$s.log | head -60; done; [ $r = 0 ] || { echo BUILD-FAILED; exit 5; }
X() { (cd $W/$1/native/rust; realpath "$(grep -oE '\(.*/zz3-[0-9a-f]+\)' $L/build-$1.log | tr -d '()' | tail -1)"); }
for set in pages aint afrac old texts; do for s in head parent; do SET=$set SIDE=$s "$(X $s)" dump > $L/dump-$s-$set.log 2>&1; echo "$s $set exit $? $(wc -l < $OUT/core-$set-$s.tsv) rows, $(grep -c '"panic"' $OUT/core-$set-$s.tsv) panics"; done; done
echo VALUES-END
