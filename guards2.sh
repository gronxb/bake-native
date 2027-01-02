source "$K/setup.sh"; cd "$W/new"; V=native/rust/vendor/taffy/src C=native/rust/crates/bake-core/src; export CARGO_TARGET_DIR=$W/gt
T="--test intrinsic_grids --test placed_margins --test margin_memory --test empty_grid_allocations"
tests() { cargo test --locked --no-fail-fast --manifest-path native/rust/Cargo.toml -p bake-core --features url-ffi $T > "$W/o.txt" 2>&1 && r=GREEN || r=RED; if ! grep -q '^test result' "$W/o.txt"; then r='NO RESULT'; grep -m3 -A4 '^error' "$W/o.txt" || true; fi; echo "MUTANT $1: $r $(grep -E '^test .* FAILED$' "$W/o.txt" | awk '{print $2}' | xargs)"; }
m() { # <name> <file> <perl> : exactly one place must change
  perl -0pi -e "$3" "$2"; if [ "$(git diff --numstat | wc -l)" != 1 ]; then echo "MUTANT $1: DID NOT APPLY"; return; fi; tests "$1"; git checkout -q -- native; }

# Do the wrong changes that the tests do not see give other places on my pages?
build "$W/new" "$W/rv-new"
P=$V/tree/taffy_tree.rs B=$V/compute/block.rs G=$V/compute/grid/mod.rs S=$V/compute/grid/track_sizing.rs
d() { perl -0pi -e "$3" "$2"; if [ "$(git diff --numstat | wc -l)" != 1 ]; then echo "DIFF $1: DID NOT APPLY"; return; fi; git diff > "$W/p.diff"; build "$PWD" "$W/rv-$1" > /dev/null; git checkout -q -- native; node "$K/diff.mjs" "$W/rv-new" "$W/rv-$1" "$1"; }
# build() puts layout.rs back, so a wrong change must be elsewhere
node "$K/diff.mjs" "$W/rv-new" "$W/rv-new" none
d 27-least-only $G 's/f32_max\(room, sum\)/sum/'
d 26-percent-basis $S 's/\.filter\(\|_\| !items\.is_empty\(\)\)//'
d 26-size-of-box-in $G 's/(axis: RequestedAxis::Both,\s*)known_dimensions: Size::NONE,/$1/'
d 27-keeps-caches $G 's/(item\.grid_area_size_cache = None;\s*)item\.min_content_contribution_cache\.width = None;\s*item\.max_content_contribution_cache\.width = None;\s*item\.minimum_contribution_cache\.width = None;/$1/'
d 27-any-columns $G 's/sum > room && columns\.iter\(\)\.any\(\|track\| track\.max_track_sizing_function\.is_fr\(\)\)/sum > room/'
d 27-given-stays $G 's/(inner_node_size\.width = fitted;\s*)given = available_grid_space;/$1/'
d 28-no-bottom $B 's/is_set\(margin\.top\) \|\| is_set\(margin\.bottom\)/is_set(margin.top)/'
d 28-percent-height $B 's/height\.tag\(\) == CompactLength::LENGTH_TAG && height\.value\(\) > 0\.0/height.value() > 0.0/'
d 28-out-of-flow $B 's/ \|\| style\.position\(\)\.is_out_of_flow\(\)//'
d 28-hidden-child $B 's/style\.box_generation_mode\(\) == BoxGenerationMode::None \|\| //'
d 28-stops-below $P 's/\(ClearState::AlreadyEmpty, Some\(_\)\) => ClearState::Cleared,//'
rm -rf "$W/new/t" "$W/main/t"
# Each part off, all tests of the crate: which fail?
T=""
m all-26-off $C/layout.rs 's/tree\.is_empty_grid = Some\(is_empty_grid\);/let _ = is_empty_grid;/'; tail -1 "$W/o.txt"; grep -c '^test result' "$W/o.txt"
m all-27-off $V/compute/grid/mod.rs 's/sum > room && columns/false && columns/'; grep -c '^test result' "$W/o.txt"
m all-28-off $V/compute/block.rs 's/if !inputs\.vertical_margins_are_collapsible\.start \|\| height > 0\.0 && !has_margin_at_start\(tree, node_id\)/if true/; s/if !own_margins_collapse_with_children\.start\s*\|\| container_outer_height > 0\.0 && !has_margin_at_start\(tree, node_id\)/if true/'; grep -c '^test result' "$W/o.txt"
