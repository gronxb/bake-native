#!/bin/bash
# core.sh <worktree> <side> <how to ask for the range> <out>: what bake-core of this tree says for each page set. The first line of each file names what made it.
set -uo pipefail; W=$1 S=$2 I=$3 OUT=$4 HERE=$(cd "$(dirname "$0")" && pwd); C=$W/native/rust/crates/bake-core; export S OUT P=$HERE/sets
python3 - "$HERE/sets/zz3.rs" "$I" > $C/tests/zz3.rs <<'Y'
import sys
print(open(sys.argv[1]).read().replace('//IMPL','impl Ext for MockDoc { unsafe fn ext(&self) -> (f32, f32, bool) { '+sys.argv[2]+' } }'))
Y
cd $W; cargo test --locked --no-run --message-format=json --manifest-path native/rust/Cargo.toml -p bake-core --features url-ffi --test zz3 > $OUT/b-$S.json || exit 1
export E=$(python3 -c "import json,sys;print([m['executable'] for m in map(json.loads,open(sys.argv[1])) if m.get('executable') and m['target']['name']=='zz3'][-1])" $OUT/b-$S.json); rm $OUT/b-$S.json
export COMMIT=$([ $S = head ] && git rev-parse HEAD~1 || git rev-parse HEAD) TREE=$(git rev-parse HEAD:native/rust/crates/bake-core/src) TAFFY=$(git rev-parse HEAD:native/rust/vendor/taffy/src) BIN=$(sha256sum "$E" | cut -d' ' -f1); cd $C
echo "$S commit $COMMIT bake-core/src $TREE taffy/src $TAFFY binary $BIN"
one() { set=$1; mkdir -p $OUT/w-$S-$set; OUT0=$OUT; OUT=$OUT0/w-$S-$set SIDE=$S SET=$set "$E" > $OUT0/z-$S-$set.txt 2>&1; r=$?; f=$OUT0/w-$S-$set/core-$set-$S.tsv
  { printf '#\t{"side":"%s","commit":"%s","core":"%s","taffy":"%s","binary":"%s","pages":"%s"}\n' $S $COMMIT $TREE $TAFFY $BIN $(sha256sum $P/$set.json | cut -d' ' -f1); cat $f; } > $OUT0/core-$set-$S.tsv; rm -r $OUT0/w-$S-$set
  echo "$S $set exit $r, $(($(wc -l < $OUT0/core-$set-$S.tsv) - 1)) pages, $(grep -c '"panic"' $OUT0/core-$set-$S.tsv) panics"; [ $r = 0 ] || { tail -40 $OUT0/z-$S-$set.txt; exit 1; }; rm $OUT0/z-$S-$set.txt; }
export -f one; ls $P/*.json | xargs -n1 basename | sed 's/.json//' | xargs -P 4 -I{} bash -c 'one {}'
