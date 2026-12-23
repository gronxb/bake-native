# Commit and layout benches for the final gate

Not for `main`. This branch keeps programs that otherwise exist on one disk only. They compare two
commits of BakeNative on one Mac: what a commit costs in the Rust core, and what it costs on iOS.

## Commands

Use a clean checkout for each side, with `node_modules` and `native/hermes/artifacts`. `KIT` is this folder.

```sh
"$KIT/build.sh" "$BASE" "$OUT/base" core && "$KIT/build.sh" "$HEAD_DIR" "$OUT/head" core
"$KIT/build.sh" "$BASE" "$OUT/base" ios  && "$KIT/build.sh" "$HEAD_DIR" "$OUT/head" ios

python3 "$KIT/gate.py" scale control "$OUT/base" "$OUT/base" "$OUT/results" 40
python3 "$KIT/gate.py" scale compare "$OUT/base" "$OUT/head" "$OUT/results" 40
```

Then the same with `perf`, and with `ios` and `SIM=<id of a booted simulator>`. Run them alone on the
machine, one after the other. A second run needs a new results folder; the script never writes over one.

## Configuration

- Core: `cargo test --release` (fat LTO), one test thread, `MockHostConfig` as the host.
- iOS: `BakeNativeKitTests` in Release with the Rust library in release, on an arm64 simulator. Xcode's injected
  libraries are taken out of the test run. A simulator says nothing about the speed of a phone.
- `layout_scale.rs` writes `doc.dpr`, which is right for `main` and `31b367050`. A commit with
  `Doc::set_device_scale` (#498) needs that call in the timed line on its side.

## What each number means

All numbers are nanoseconds, lower is better.

| Program | Row | One sample |
| --- | --- | --- |
| `scale` | `<scale>x first` | first commit of a scroll view with 24 rows of 1 to 4 texts |
| | `<scale>x text` | commit after one text in a box of fixed size changed |
| | `<scale>x padding` | commit after the padding of one row changed, so layout runs |
| | `<scale>x scroll` | commit after the scroll offset changed |
| `perf` | the five rows of `bake-core/src/doc/perf.rs` | median per operation, printed by the test itself |
| `ios` | `all` | background change on 40 paragraphs of five texts, one commit |
| | `one` | the same on one paragraph; 400 commits are timed together, the number is per commit |
| | `flex` | commit after the width of nested flex boxes with 24 texts changed |

`scale` takes the p50 of 1,000 commits, `ios` the median of 4,000 samples (`one`: 400).

## Reading the result

- A pair is one run of each side; the order alternates. A pair with a failed run or a missing row is dropped and
  named, and the script then ends with exit code 1. All other pairs count.
- The change is the median of the change within each pair. In brackets: the 95 % range from a bootstrap over the
  pairs with a fixed seed. The limit is 3 % for the change.
- If the range of the control is wider than 3 points, the row says "cannot answer". That is not a pass.
- Rows below 100 ns are a few steps of the clock and get no percentage: also "cannot answer". On an M-series Mac
  this is so for `text` and `scroll` of `scale`.
- The number of pairs may change after the control, but not after the first comparison.

Every run is kept in `<results>/<program>-<mode>.jsonl` with exit code, load and output.
