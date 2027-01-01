# Review of #1728: hand-over

Parent `15df7cce487f`, head `6c4d84305974`. There is no verdict yet.

**Nothing in Rust was built or run.** The probes pass a syntax check only. A compile error is possible: repair it in `probes/`. Only the Chromium page was run.

## Files

- `probes/rv_text.rs`: fixed cases and the random comparison
- `probes/rv_cost.rs`: host calls, time and allocations
- `mutants.txt`: 20 wrong changes, one per line: `name|file below native/rust/crates|perl substitution`. Each one applies to the head.
- `run.sh`: does everything below in order
- `chrome.mjs`, `chrome-values.txt`: the Chromium page and its values

## Run

All: `bash run.sh <clone with both commits> <empty work folder>`. `BATCHES=5` makes the random part shorter. It has no guard for disk space or time.

By hand: copy `probes/*.rs` to `native/rust/crates/bake-core/tests/` in a copy of each commit. Use one target folder for each copy. Then, for example:

```sh
cargo test --manifest-path native/rust/Cargo.toml --profile unit-perf -p bake-core --features url-ffi --test rv_text rv_fixed -- --nocapture
```

The others are `--test rv_text rv_random`, `--test rv_cost rv_calls` and `--test rv_cost rv_time`. For the time, add `--test-threads 1` and run nothing beside it.

Chromium: `PLAYWRIGHT_FROM=<a package.json beside an installed playwright> CHROME=<browser, optional> node chrome.mjs`

## What each part compares

The probes print and do not assert. A green test run alone says nothing: read the output.

- **`rv_fixed`**: after each step, what the mock host has for each shown text, against a page built new with the same state. Script pages and restored pages. Lines start with `FIXED`, sums with `FIXED-TOTAL`. Bits of `wrong`: 1 text runs, 2 inline pieces, 4 accessibility text, 8 frame, 16 another number of texts. A case is WRONG for bits 1, 2 or 4, so look for bit 16 by eye. Groups:
  - a text changes while it is `display: none`, then shows again
  - the `display` of a part of a paragraph, 30 pairs, 7 ways
  - a text without an element in a box, 26 style changes, 5 ways
  - a color transition, then another window height
  - `unbroken` in a grid with fixed tracks
- **`rv_random`**: 8 commits for each seed, the same seeds on both sides. `RV_FROM`, `RV_SEEDS` and `RV_SECS` set the range, `RV_OUT` writes one line per seed, `RV_LIST=1,2` shows seeds in full. Only "right at the parent and wrong at the head" is a regression. The hash of the new page must be the same on both sides.
- **`rv_calls`**: all host calls by kind, on pages with 1,000 texts, script and restored, for 16 changes. It has text color, text shadow and `overflow: clip` too.
- **`rv_time`**: median time and allocations of a commit, 8 changes.
- **Mutants**: first against `text_sent_once` only. What survives runs against all tests of bake-core.
- **New tests on the parent**: `text_sent_once.rs` of the head on the code of the parent. Failures must be assertions.

Limits: the random part has no `:focus`, no transitions and no modal. `text-shadow` is not in the text runs. The mock host does not show when a real host loads a font.

## Found by reading, not run

Files are below `native/rust/crates/bake-core/src/doc/`.

1. **Likely a regression: a text that changes while it is hidden.** `host_apply.rs:124` clears all marks of a node that is `display: none` itself, and sends nothing. Later a media query or a stylesheet shows it. The parent marks every text then. The head marks it only when its style changed in this restyle, and `text_meta` has no text, font family, `font-synthesis`, white space, tab size or `word-break`. So the host should keep the old ones. Example: `hidden sm:block`, the text changes in a narrow window, and the window gets wider. The shadcn pagination example uses that class. A text that was never shown is sent, because it has no view yet. A text below a hidden box keeps its marks. A changed part of a hidden paragraph keeps its marks too.
2. **Possible regression: after a color transition.** The last frame goes to the host without a commit (`animation.rs`). It sends the text without tab stops, `break-all` break points, the cut of a last line break, or balanced lines. That defect is on the parent too, but there the next new height or stylesheet repairs it. On the head it may stay.
3. **Calls, not stale: a paragraph with a hidden part.** Nothing clears the marks of a `display: none` part, so its paragraph may be sent at each restyle of the whole page. The issue asks for 0. Row `line with a hidden part`.
4. **Text fields** get a new family only when another value of `text_meta` changes too. The same on both sides.
5. **The reset in `pass_font_to_texts`.** Each measurement writes `unbroken_from` again, so the line matters only when nothing measures the text. A grid with fixed rows and columns, `letter-spacing` and a new family may be such a case: group `unbroken in fixed tracks`. If the mutant `no-unbroken-reset` gives a wrong `unbroken` there, that case is the proposed test. `run.sh` does not run the probes on mutants: do this one by hand.

Read and no problem found:

- The inherited values (size, weight, white space, tab size, direction and others) mark each text by the comparison of `InheritedStyle`.
- Color, opacity and `font-synthesis` of paragraph runs are compared in `sync_runs`.
- `joins_previous` depends on fonts and text, and both mark the text.
- Android and the C ABI compare family, shadow, `font-variant-numeric` and underline offset in a walk of their own, so they do not need `set_text` for them. GPUI was not checked for this.
- Only `Tag::Text` gives a text view, so no other element misses the new marks.
- The pixel ratio, font scale, color scheme, direction, language, late font and first stylesheet still send all texts.

Chromium: a text in a box follows a new family, `font-synthesis` and white space of the box, so the repair goes in the right direction.

## Not done

Every Rust build and run, all counts and times, the new tests on the parent, all mutants, and the full read of changeset, comments and names. The check for legacy names was not confirmed.
