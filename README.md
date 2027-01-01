# Review cases for #1741 (head 37e97458a7ae, parent c1606bfc7948)

Read `findings.md` first. This branch holds no product code and is not to be merged.

| File | What it is |
| --- | --- |
| `data/cases.json` | 17 cases: page, state, element, the value of Chromium, of the parent and of the head, with the text on the element and with the text in a child |
| `data/pages.json` | The pages of these cases, with the numbers of the full set, and the two style sheets |
| `data/expected.json.gz` | The values of Chromium 159.0.8154.6 for all 3,824 pages |
| `probe/rv_pages.rs` | The probe: an integration test of bake-core that writes every state of every page |
| `probe/check.mjs` | Compares the output of the probe with `cases.json` |
| `probe/pseudo_text_cases.rs` | The same cases as ordinary tests, for defects 1, 2 and 3. At this head the tree test passes and the other three fail. At the parent all four fail |
| `revert/tree-*.patch` | Defect 2: each one puts one line of `a11y/snapshot.rs` back to the parent |
| `probe/gen.mjs`, `sheet.mjs` | Make the full set |
| `probe/chrome.mjs` | Asks Chromium again. Needs playwright-core (`PWREQ`), a browser (`CHROME`) and Liberation Mono |
| `probe/compare.mjs` | Compares the full set with Chromium, parent and head |
| `review.yml.txt` | The order of the steps of the review on Linux, as text so that it starts nothing. It also uses files for the cost that are not here |

## Run the cases

`$B` is this folder, `$T` a checkout of the commit to check, `$O` an empty folder.

1. `cp $B/probe/rv_pages.rs $T/native/rust/crates/bake-core/tests/`
2. In `$T/native/rust`: `RV_IN=$B/data/pages.json RV_OUT=$O/out.jsonl cargo test -p bake-core --features url-ffi --test rv_pages`
3. `node $B/probe/check.mjs $O/out.jsonl`

At this head 25 lines say `WRONG`, at the parent 21. The goal for #1741 is no `WRONG` at `text on the element` in defects 1, 2 and 3. The cases `parent` are older faults.

## See that a test notices defect 2

1. `cp $B/probe/pseudo_text_cases.rs $T/native/rust/crates/bake-core/tests/`
2. In `$T`: `git apply $B/revert/tree-label-272.patch`
3. In `$T/native/rust`: `cargo test -p bake-core --features url-ffi --test pseudo_text_cases the_tree` must fail.
4. In `$T`: `git apply -R $B/revert/tree-label-272.patch`. Do the same with `tree-value-297` and `tree-text-393`.

Without the new test, all tests of bake-core stay green with each of the three patches.

## Run the full set

1. `node $B/probe/gen.mjs 1800 20270141 $O/pages.json`
2. Steps 1 and 2 above with `RV_IN=$O/pages.json`, once at the parent and once at the head, each with its own `RV_OUT`.
3. `node --max-old-space-size=6000 $B/probe/compare.mjs $O/pages.json $B/data/expected.json.gz $O/parent.jsonl $O/head.jsonl`
