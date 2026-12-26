#!/bin/bash
# Not for a merge. Red without the product change, green with it, then one planted fault after another.
OLD=d1bfbbbd70d97fe023412dcb0da979d382705ec3 # the product before the change
PRODUCT=665d127735a174a6a65246729a2bc0140e2db428
O="${RUNNER_TEMP:?}/page-root"; mkdir -p "$O"; : > "$O/summary.txt"; bad=0
PROOF=$(cd "$(dirname "$0")" && pwd)
say() { echo "$*" | tee -a "$O/summary.txt"; }
# cargo <name> <arguments>: prints the numbers and each red test with its message. The answer is the exit code of cargo.
run() {
  name=$1; shift
  cargo test --manifest-path native/rust/Cargo.toml --locked --profile unit-perf --no-fail-fast "$@" > "$O/$name.log" 2>&1; x=$?
  say "$name: exit $x, $(awk '/^test result/{p+=$4;f+=$6;i+=$8}END{print p+0" passed, "f+0" failed, "i+0" ignored"}' "$O/$name.log")"
  grep -E '^error|^test .*FAILED|^SIG|signal:' "$O/$name.log" | sort -u | head -40 | tee -a "$O/summary.txt"
  return $x
}
green() { run "$@" || { bad=1; grep -E 'panicked at' -A6 "$O/$1.log" | head -80; tail -5 "$O/$1.log"; }; }
# A red that did not come from a test (a build error) proves nothing. The rest: the tests that have to be red.
red() {
  name=$1; expected=$2; shift 2
  if run "$name" "$@"; then say "  WRONG: green"; bad=1; fi
  for test in $expected; do grep -qE "^test (.*::)?$test \.\.\. FAILED" "$O/$name.log" || { say "  WRONG: $test is not red"; bad=1; }; done
}
at() { git checkout -q --detach "$1" && [ -z "$(git status --porcelain --untracked-files=no)" ] && say "== $2: $(git rev-parse HEAD)"; }
CORE=(-p bake-core --features url-ffi)
FAST=("${CORE[@]}" --test fixed_box_overflow --test fixed_box_counts --test random_screens)

at $PRODUCT "today's tests, product before the change" || exit 1
SRC=native/rust/crates/bake-core/src; git checkout -q $OLD -- $SRC/doc/fixed_text.rs $SRC/layout/fixed_box.rs $SRC/layout/page_root.rs || exit 1; git diff --cached --stat
red red-core "a_text_that_ends_inside_runs_no_layout_until_one_ends_below a_text_that_ran_out_of_its_box_and_ended_inside_costs_no_layout a_label_in_the_page_runs_no_layout_when_its_letters_come_from_another_script letters_of_another_font_have_the_end_of_a_new_document" "${FAST[@]}"
red red-desktop fixed_box_text_replaces_owned_runs_without_relayout -p bake-host-gpui --test native_host_contract

git checkout -q $PRODUCT -- native; at $PRODUCT "with the product change" || exit 1
RANDOM_SCREENS=1,1000 green random-1000 "${CORE[@]}" --test random_screens -- --nocapture --test-threads=1
grep -E 'runs out of its fixed box|histories: |^in a page' "$O/random-1000.log" | tee -a "$O/summary.txt"
green core "${CORE[@]}"
green counts "${CORE[@]}" --test fixed_box_counts -- --nocapture --test-threads=1
grep -E 'layouts for' "$O/counts.log" | tee -a "$O/summary.txt"
green hosts -p bake-abi -p bake-host-android
green desktop -p bake-host-gpui
green jsi -p bake-jsi

fault() { git checkout -q -- native && python3 "$PROOF/fault.py" "$1" && say "== planted: $1" || { say "  WRONG: $1 not planted"; bad=1; }; }
fault width-not-looked-at; red fault-width a_text_that_gets_wider_than_its_box_changes_the_range "${FAST[@]}"
fault growing-page-too; red fault-growing a_page_that_grows_follows_a_text_that_ends_inside_the_window "${FAST[@]}"
fault full-page-not-known; red fault-full-page a_text_that_ends_inside_runs_no_layout_until_one_ends_below "${FAST[@]}"
fault old-content-not-compared; red fault-old a_text_that_ends_inside_runs_no_layout_until_one_ends_below "${FAST[@]}"
fault shrunk-text-inside; red fault-shrunk "a_shrunk_text_in_a_column_runs_a_layout_only_for_another_height a_shrunk_text_that_ends_inside_the_page_runs_a_layout_for_another_height" "${FAST[@]}"
fault layer-from-the-page; red fault-layer a_page_with_a_margin_moves_no_layer "${CORE[@]}" --test modal_in_list_row
fault bare-page-as-high-as-the-window; red fault-bare "" "${CORE[@]}" --test page_root
git checkout -q -- native

echo; echo "SUMMARY"; cat "$O/summary.txt"; [ $bad = 0 ] && echo "ALL AS EXPECTED" || echo "NOT AS EXPECTED"
exit $bad
