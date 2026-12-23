# Commit, layout and start-up benches for the final gate

Not for `main`. This branch keeps programs that otherwise exist on one disk only. They compare two
commits of BakeNative on one Mac: what a commit costs in the Rust core and on iOS, and how long an app takes to start.

## Commands

Use a clean checkout for each side, with `node_modules` and `native/hermes/artifacts`. `KIT` is this folder.

```sh
"$KIT/build.sh" "$BASE" "$OUT/base" core && "$KIT/build.sh" "$HEAD_DIR" "$OUT/head" core
"$KIT/build.sh" "$BASE" "$OUT/base" ios  && "$KIT/build.sh" "$HEAD_DIR" "$OUT/head" ios
"$KIT/build.sh" "$BASE" "$OUT/base" start && "$KIT/build.sh" "$HEAD_DIR" "$OUT/head" start

python3 "$KIT/gate.py" scale control "$OUT/base" "$OUT/base" "$OUT/results" 40
python3 "$KIT/gate.py" scale compare "$OUT/base" "$OUT/head" "$OUT/results" 40
```

Then the same with `perf`, and with `ios` and `start` and `SIM=<id of a booted simulator>`. `start` takes 12 pairs, the others 40. Run them alone on the
machine, one after the other. A second run needs a new results folder; the script never writes over one.

## Configuration

- Core: `cargo test --release` (fat LTO), one test thread, `MockHostConfig` as the host.
- iOS: `BakeNativeKitTests` in Release with the Rust library in release, on an arm64 simulator. Xcode's injected
  libraries are taken out of the test run. A simulator says nothing about the speed of a phone.
- `start`: `examples/norrow` and `examples/norrow/react` in `benchmarks/ios-device`, Release, with their own source on each side.
  The method is that of `benchmarks/pr475` on `test/475-bench-2`.
- `layout_scale.rs` writes `doc.dpr`, which is right for `main` and `31b367050`. A commit with
  `Doc::set_device_scale` (#498) needs that call in the timed line on its side.

## What each number means

All numbers are nanoseconds, start-up is in milliseconds. Lower is better.

| Program | Row | One sample |
| --- | --- | --- |
| `scale` | `<scale>x first` | first commit of a scroll view with 24 rows of 1 to 4 texts |
| | `<scale>x text` | one text in a box of fixed size changes, and the commit |
| | `<scale>x padding` | commit after the padding of one row changed, so layout runs |
| | `<scale>x scroll` | the scroll offset changes, and the commit moves a box that follows an anchor in the list |
| `perf` | the five rows of `bake-core/src/doc/perf.rs` | median per operation, printed by the test itself |
| `ios` | `all` | background change on 40 paragraphs of five texts, one commit |
| | `one` | the same on one paragraph; 400 commits are timed together, the number is per commit |
| | `flex` | commit after the width of nested flex boxes with 24 texts changed |
| `start` | `<renderer> firstCommitMs` | the host's own time of the first commit, one cold start |
| | `<renderer> processHydratedMs` | age of the process when the app can be used, one cold start |

`scale` takes the p50 of 1,000 samples. A sample of `first` and `padding` is one commit; the change before it is not
timed. One commit of `text` or `scroll` is too short for the clock (steps of about 42 ns), so a sample is 1,000 or 20
changes with their commits, and the number is per commit. Each change has another value than the one before. The
program counts the commits that wrote something to the host and refuses the row if one did not; what the change
itself wrote does not count. A scroll without an
anchored box gives the core nothing to do, so there is no time to compare for it.

`ios` takes the median of 4,000 samples (`one`: 400).

## Reading the result

- A pair is one run of each side; the order alternates. A pair with a failed run or a missing row is dropped and
  named, also when the start did not take over the first-screen snapshot, and the script then ends with exit code 1. All other pairs count.
- The change is the median of the change within each pair. In brackets: the 95 % range from a bootstrap over the
  pairs with a fixed seed. The limit is 3 % for the change.
- If the range of the control is wider than 3 points, the row says "cannot answer". That is not a pass.
- Start-up also gives the difference in milliseconds.
- The number of pairs may change after the control, but not after the first comparison.

Every run is kept in `<results>/<program>-<mode>.jsonl` with exit code, load and output.
