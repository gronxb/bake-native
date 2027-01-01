# Review cases for #1716 (head 7e4a498a94e7, parent feca7cae5e1f)

Read `findings.md` first. This folder holds no product code and is not to be merged.

| File | What it is |
| --- | --- |
| `job/probe/gen.mjs` | Makes the random pages: `node job/probe/gen.mjs 2400 20270101 pages.json` |
| `job/probe/expected.json.gz`, `styles.json.gz` | Values, and computed styles and boxes, of Chromium 159.0.8154.6 for them |
| `job/probe/hand.json`, `hand-expected.json` | The smallest inputs of each cause. `make-hand.mjs <folder>` makes them |
| `job/probe/kill.json`, `kill-expected.json` | 22 pages for the wrong changes that no test notices. `make-kill.mjs <folder>` makes them after `make-hand.mjs` |
| `job/probe/chrome.mjs`, `styles.mjs` | Ask Chromium. Set `PW` (a folder with playwright-core and pngjs) and `CHROME` (the program) |
| `job/probe/rv_pages.rs` | The probe of the core, an integration test of bake-core. `RV_IN`: pages, `RV_OUT`: answers |
| `job/probe/rv_list.rs`, `rv_fixed.rs` | Host calls one by one, and by kind |
| `job/probe/rv_read.rs`, `rv_cost.rs`, `sheets.mjs`, `cost2.sh` | Instruction counts with cachegrind |
| `job/probe/compare.mjs`, `hand.mjs` | Chromium, parent and head side by side |
| `job/probe/order.mjs`, `own2.mjs`, `bad.mjs` | The separate order model, and the right -> wrong points judged with it |
| `job/probe/mutants.mjs`, `kill.mjs` | The 41 wrong changes, and the living ones against the pages |
| `job/probe/fix.mjs` | The repair as an experiment. Version 2, not compiled yet |
| `job/*.yml.txt` | The order of all steps on Linux, as text so that it starts nothing. `review`: pages, repair and living changes (not run yet). `cost`: section 4 to 6. `mutants`: section 3 |
| `results/` | What `findings.md` is made from |

## Run the pages

1. `node job/probe/gen.mjs 2400 20270101 pages.json`
2. Copy `rv_pages.rs` to `native/rust/crates/bake-core/tests/` of two checkouts, head and parent.
3. In each: `RV_IN=<pages.json> RV_OUT=<side>.jsonl cargo test --manifest-path native/rust/Cargo.toml -p bake-core --features bake-core/url-ffi --test rv_pages`. Use absolute paths: the test runs in the folder of its crate.
4. `node job/probe/compare.mjs pages.json job/probe/expected.json.gz parent.jsonl head.jsonl`
5. `gzip *.jsonl`, then `node own2.mjs . head`. Every point it calls "head WRONG for its own boxes, parent right" must go: that is the measure for a repair, 0.

For the smallest inputs take `hand.json` as `RV_IN`.
