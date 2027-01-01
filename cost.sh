#!/bin/bash
# Release instructions at both commits; and, in a copy of the head, how often the page is walked and how many boxes that visits.
set -u; B=native/rust/crates/bake-core; cd $W; command -v valgrind || { sudo apt-get update > /dev/null 2>&1; sudo apt-get install -y --no-install-recommends valgrind > /dev/null; }; valgrind --version
# First: pages from right to left at fractional ratios at both commits, and changes in the middle of animations at the head.
( cd $W; export P=$W/p; for s in head parent; do cp -r $s z$s; done; E='impl Ext for MockDoc { unsafe fn ext(\&self) -> (f32, f32, bool) {'
sed "s|^//IMPL|$E let e = self.page_extent(); (e.width, e.height, e.scrolls_sideways) } }|" p/zz3.rs > zhead/native/rust/crates/bake-core/tests/zz3.rs; sed "s|^//IMPL|$E (widest(self), self.content_height(), true) } }|" p/zz3.rs > zparent/native/rust/crates/bake-core/tests/zz3.rs; cp p/zz4.rs zhead/native/rust/crates/bake-core/tests/
zb() { (cd $W/z$1/native/rust/crates/bake-core && cargo test -p bake-core --features url-ffi --test zz3 $2 --no-run > $L/zbuild-$1.log 2>&1 || grep -E '^error' -A9 $L/zbuild-$1.log | head -50; SET=rtl SIDE=$1 cargo test -p bake-core --features url-ffi --test zz3 > $L/zdump-$1.log 2>&1; SET=min SIDE=$1 cargo test -p bake-core --features url-ffi --test zz3 >> $L/zdump-$1.log 2>&1; wc -l $OUT/core-rtl-$1.tsv $OUT/core-min-$1.tsv); }; zb head "--test zz4" & zb parent "" & wait
cd zhead/native/rust/crates/bake-core; N=60000 SHOW=14 timeout 600 cargo test -p bake-core --features url-ffi --test zz4 -- --nocapture 2>&1 | cut -c1-7000 > $OUT/zz4.log; grep -E '^(REACHED|ZZ4)' $OUT/zz4.log )
cp -r head headw
for s in head parent headw; do sed 's|^//WALKS|fn walks() -> String { String::new() }|' p/cost3.rs > $s/$B/tests/cost3.rs; done
sed 's|^//WALKS|fn walks() -> String { let (a, b) = bake_core::doc::rv_walks(); format!("walks {a} boxes {b}") }|' p/cost3.rs > headw/$B/tests/cost3.rs
python3 - <<'P'
f='headw/native/rust/crates/bake-core/src/doc/page_style.rs'; s=open(f).read()
def r(a,b):
    global s; assert s.count(a)==1,a; s=s.replace(a,b)
r("    unsafe fn page_sides(&self) -> Option<(Sides, f32)> {\n","    unsafe fn page_sides(&self) -> Option<(Sides, f32)> {\n        RV_A.fetch_add(1, std::sync::atomic::Ordering::Relaxed);\n")
r("        for &c in children {\n            if c.is_null() || matches!((*c).computed.position, POSITION_ABSOLUTE","        for &c in children {\n            RV_B.fetch_add(1, std::sync::atomic::Ordering::Relaxed);\n            if c.is_null() || matches!((*c).computed.position, POSITION_ABSOLUTE")
s+="\nstatic RV_A: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);\nstatic RV_B: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);\npub fn rv_walks() -> (usize, usize) { (RV_A.load(std::sync::atomic::Ordering::Relaxed), RV_B.load(std::sync::atomic::Ordering::Relaxed)) }\n"
open(f,'w').write(s)
f='headw/native/rust/crates/bake-core/src/doc.rs'; s=open(f).read(); r("pub use page_style::PageExtent;","pub use page_style::{PageExtent, rv_walks};"); open(f,'w').write(s)
P
b() { (cd $W/$1/native/rust && cargo test ${2:-} -p bake-core --features url-ffi --test cost3 --no-run > $L/cbuild-$1.log 2>&1); }
b head --release & x=$!; b parent --release & y=$!; b headw & z=$!; wait $x $y $z; for s in head parent headw; do grep -E '^error' -A9 $L/cbuild-$s.log | head -40; done
X() { (cd $W/$1/native/rust; realpath "$(grep -oE '\(.*/cost3-[0-9a-f]+\)' $L/cbuild-$1.log | tr -d '()' | tail -1)"); }; export XH=$(X head) XP=$(X parent) XW=$(X headw)
one() { SCENE=$2 F=$3 valgrind --tool=cachegrind --cache-sim=no --cachegrind-out-file=/dev/null "$1" cost --nocapture 2>&1 | awk '/GOT/{g=substr($0,index($0,"GOT")+4)} /I +refs/{gsub(",","",$NF);i=$NF} END{print i"|"g}'; }
row() { s=$1; f0=$2; f=$3; for c in head:$XH parent:$XP; do a=$(one ${c#*:} $s $f0); z=$(one ${c#*:} $s $f); echo "COST $s ${c%%:*} frames $f0..$f instructions $(( ${z%%|*} - ${a%%|*} )) each $(( (${z%%|*} - ${a%%|*}) / (f - f0) )) | ${z#*|}"; done; w0=$(SCENE=$s F=$f0 $XW cost --nocapture 2>&1 | grep -oE 'walks.*'); w=$(SCENE=$s F=$f $XW cost --nocapture 2>&1 | grep -oE 'walks.*'); echo "WALKS $s before $w0, after $w"; }; export -f one row
{ for k in height layout width transform hover idle scroll; do echo "$k:1 10 60"; done; echo "height:1:500 10 60"; echo "layout:1:500 10 60"; echo "layout:1:100 10 60"; echo "width:1:100 10 60"; echo "mount:1 1 4"
for a in 1 10 100 1000; do echo "same:$a 9 12"; echo "same:$a 3 8"; echo "sameopacity:$a 9 12"; echo "steps:$a 9 12"; echo "transition:$a 9 12"; echo "cancelall:$a 4 6"; n=$((a + 12)); for k in each opacityeach stepseach forwardseach transitioneach; do echo "$k:$a 9 $n"; done; echo "fareach:$a 9 $n"; echo "cancel:$a 1 $n"; echo "loop:$a 9 69"; done; } > list
xargs -P 4 -L 1 bash -c 'row "$@"' _ < list; echo COST-END
