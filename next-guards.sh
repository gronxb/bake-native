source "$K/setup.sh"; cd "$W/new"; V=native/rust/vendor/taffy/src C=native/rust/crates/bake-core/src; export CARGO_TARGET_DIR=$W/gt
T="--test intrinsic_grids --test placed_margins --test margin_memory --test empty_grid_allocations"
tests() { cargo test --locked --no-fail-fast --manifest-path native/rust/Cargo.toml -p bake-core --features url-ffi $T > "$W/o.txt" 2>&1 && r=GREEN || r=RED; if ! grep -q '^test result' "$W/o.txt"; then r='NO RESULT'; grep -m3 -A4 '^error' "$W/o.txt" || true; fi; echo "MUTANT $1: $r $(grep -E '^test .* FAILED$' "$W/o.txt" | awk '{print $2}' | xargs)"; }
m() { # <name> <file> <perl> : exactly one place must change
  i=$((${i:-0}+1)); if [ -n "$SETS" ] && [ $((i%3)) != "$SETS" ]; then return; fi
  perl -0pi -e "$3" "$2"; if [ "$(git diff --numstat | wc -l)" != 1 ]; then echo "MUTANT $1: DID NOT APPLY"; return; fi; tests "$1"; git checkout -q -- native; }
tests whole
m 26-off $C/layout.rs 's/tree\.is_empty_grid = Some\(is_empty_grid\);/let _ = is_empty_grid;/'
m 27-off $V/compute/grid/mod.rs 's/sum > room && columns/false && columns/'
m 28-off $V/compute/block.rs 's/if !inputs\.vertical_margins_are_collapsible\.start \|\| height > 0\.0 && !has_margin_at_start\(tree, node_id\)/if true/; s/if !own_margins_collapse_with_children\.start\s*\|\| container_outer_height > 0\.0 && !has_margin_at_start\(tree, node_id\)/if true/'
m 28-first-return $V/compute/block.rs 's/if !inputs\.vertical_margins_are_collapsible\.start \|\| height > 0\.0 && !has_margin_at_start\(tree, node_id\)/if true/'
m 28-second-return $V/compute/block.rs 's/if !own_margins_collapse_with_children\.start\s*\|\| container_outer_height > 0\.0 && !has_margin_at_start\(tree, node_id\)/if true/'
m 26-percent-basis $V/compute/grid/track_sizing.rs 's/\.filter\(\|_\| !items\.is_empty\(\)\)//'
m 26-ratio-scroll $V/tree/taffy_tree.rs 's/\(is_scroll_container \|\| !has_automatic_minimum\)/!has_automatic_minimum/'
m 26-ratio-minimum $V/tree/taffy_tree.rs 's/\(is_scroll_container \|\| !has_automatic_minimum\)/is_scroll_container/'
m 26-areas $V/compute/grid/mod.rs 's/template\.max\(areas\)/{ let _ = areas; template }/'
m 26-areas-only $V/tree/taffy_tree.rs 's/\|\| style\.grid_template_areas\.is_some\(\)//'
m 26-own-text $C/layout/measure.rs 's/&& node\.text\.as_deref\(\)\.is_none_or\(str::is_empty\)\n\}/\n}/'
m 26-own-image $C/layout/measure.rs 's/&& node\.image_natural_size\.is_none\(\)//'
m 26-own-control $C/layout/measure.rs 's/&& node\.control\.is_none\(\)//'
m 26-own-custom $C/layout/measure.rs 's/&& node\.custom\.is_none\(\)//'
m 26-kinds $C/layout/measure.rs 's/matches!\(node\.effective_view_kind\(\), VIEW_KIND_VIEW \| VIEW_KIND_SCROLL\)/true/'
m 26-size-of-box-in $V/compute/grid/mod.rs 's/(axis: RequestedAxis::Both,\s*)known_dimensions: Size::NONE,/$1/'
m 27-no-room-arm $V/compute/grid/track_sizing.rs 's/axis == AbstractAxis::Inline && room <= 0\.0/false \&\& room <= 0.0/'
m 27-room-only $V/compute/grid/mod.rs 's/f32_max\(room, sum\)/room/'
m 27-least-only $V/compute/grid/mod.rs 's/f32_max\(room, sum\)/sum/'
m 27-keeps-caches $V/compute/grid/mod.rs 's/(item\.grid_area_size_cache = None;\s*)item\.min_content_contribution_cache\.width = None;\s*item\.max_content_contribution_cache\.width = None;\s*item\.minimum_contribution_cache\.width = None;/$1/'
m 27-any-columns $V/compute/grid/mod.rs 's/sum > room && columns\.iter\(\)\.any\(\|track\| track\.max_track_sizing_function\.is_fr\(\)\)/sum > room/'
m 27-given-stays $V/compute/grid/mod.rs 's/(inner_node_size\.width = fitted;\s*)given = available_grid_space;/$1/'
m 28-zero-height $V/compute/block.rs 's/\|\| height > 0\.0 && !has/|| !has/; s/\|\| container_outer_height > 0\.0 && !has/|| !has/'
m 28-only-first-level $V/compute/block.rs 's/!is_closed && has_margin_at_start\(tree, child\)/false/'
m 28-no-bottom $V/compute/block.rs 's/is_set\(margin\.top\) \|\| is_set\(margin\.bottom\)/is_set(margin.top)/'
m 28-only-first-child $V/compute/block.rs 's/if found \|\| is_closed \|\| has_height/if true || found || is_closed || has_height/'
m 28-percent-height $V/compute/block.rs 's/height\.tag\(\) == CompactLength::LENGTH_TAG && height\.value\(\) > 0\.0/height.value() > 0.0/'
m 28-out-of-flow $V/compute/block.rs 's/ \|\| style\.position\(\)\.is_out_of_flow\(\)//'
m 28-hidden-child $V/compute/block.rs 's/style\.box_generation_mode\(\) == BoxGenerationMode::None \|\| //'
m 28-never-clears $V/tree/taffy_tree.rs 's/self\.margin_at_start\.take\(\)/self.margin_at_start/'
m 28-stops-below $V/tree/taffy_tree.rs 's/\(ClearState::AlreadyEmpty, Some\(_\)\) => ClearState::Cleared,//'
git status --short | head
if [ -n "$SETS" ] && [ "$SETS" != 0 ]; then exit 0; fi
# Does my comparison of a changed page see a real fault? The memory that is never cleared must give other places than a new page.
unset CARGO_TARGET_DIR; npm_ok=1; (build "$W/main" "$W/rv-main"); perl -0pi -e 's/self\.margin_at_start\.take\(\)/self.margin_at_start/' $V/tree/taffy_tree.rs; test "$(git diff --numstat | wc -l)" = 1; build "$W/new" "$W/rv-stale"
CARGO_TARGET_DIR="$W/new/t" cargo build -q --locked --profile unit-perf --manifest-path native/rust/Cargo.toml -p bake-css-lint; cp t/unit-perf/bake-css-lint "$W/lint"
MAIN=$W/rv-main NEW=$W/rv-stale LINT=$W/lint PW=$RUNNER_TEMP/pw/package.json FONT=$PWD/packages/core/fonts/GeistMono-Variable.ttf OUT=$W/out MIN=0 node "$K/drive.mjs" mar 2000 550011 280 | grep -v STALE | tee "$W/stale.txt" | grep -E 'CHANGES|planted'
n=$(sed -n 's/.*only in new \([0-9]*\)$/\1/p' "$W/stale.txt"); echo "CONTROL a memory that is never cleared: ${n:-0} pages unlike a new one"; test "${n:-0}" -gt 0
