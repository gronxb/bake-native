# variant.sh <name> <main> <new>: the files of one variant in the current tree. Stops when a part was not found.
set -e; v=$1 A=$2 B=$3; T=native/rust/vendor/taffy/src C=native/rust/crates/bake-core/src
git checkout -q -f "$([ $v = main ] && echo $A || echo $B)"
block() { git show $A:$T/compute/block.rs > $T/compute/block.rs; }
core() { git show $A:$C/layout.rs > $C/layout.rs; git show $A:$C/layout/measure.rs > $C/layout/measure.rs; }
tree() { perl -0pi -e 's/match \(self\.cache\.clear\(\), self\.margin_at_start\.take\(\)\) \{.*?\n        \}\n/self.cache.clear()\n/s; s/(nodes\[node_id\.into\(\)\]\.)mark_dirty\(\)/$1cache.clear()/g' $T/tree/taffy_tree.rs; ! grep -q 'margin_at_start.take' $T/tree/taffy_tree.rs; }
grid() { for f in mod track_sizing; do git show $A:$T/compute/grid/$f.rs > $T/compute/grid/$f.rs; done
  perl -0pi -e 's/, compute::grid::empty_grid_tracks//; s/ *\/\/ BAKE patch 26: the tracks of a grid are there without children too\.\n *#\[cfg\(feature = "grid"\)\]\n *\(Display::Grid, false\)[^\n]*\n//; s/if is_open \{ empty_grid_tracks\(self, node, inputs\) \} else \{ Size::ZERO \}/if is_open { Size::ZERO } else { Size::ZERO }/' $T/tree/taffy_tree.rs; ! grep -q 'empty_grid_tracks\|=> tree.compute_empty_grid' $T/tree/taffy_tree.rs; }
never() { perl -0pi -e "s/\n((?:pub(?:\\(super\\))? )?fn $2[<(])/\n#[inline(never)]\n\$1/" $T/compute/$1; grep -A1 'inline(never)' $T/compute/$1 | grep -q "fn $2[<(]"; }
case $v in main|new) ;; no-block) block;; no-tree) tree;; no-grid) grid;; no-core) core;; only-grid) block; tree;;
  never-grid) never grid/mod.rs compute_grid;; never-tracks) never grid/mod.rs compute_grid; never grid/track_sizing.rs track_sizing_algorithm;;
  never-const) never grid/mod.rs compute_container_constants;;
  never-all) never grid/mod.rs compute_grid; never block.rs compute_block_layout; never flexbox.rs compute_flexbox_layout;; *) exit 9;; esac
echo "VARIANT $v of $(git rev-parse HEAD): files changed $(git diff --name-only | wc -l | tr -d ' ')"; case $v in main|new) ;; *) ! git diff --quiet;; esac
