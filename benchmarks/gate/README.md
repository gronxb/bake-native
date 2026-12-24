# Commit, layout and start-up benches for the final gate

Not for `main`. This branch keeps programs that otherwise exist on one disk only. They compare two
commits of BakeNative on one Mac: what a commit costs in the Rust core and on iOS, how long an app takes to start,
and how much work a scroll of a live list is.

## Commands

Use a clean checkout for each side, with `node_modules` and `native/hermes/artifacts`. `KIT` is this folder.

```sh
"$KIT/build.sh" "$BASE" "$OUT/base" core && "$KIT/build.sh" "$HEAD_DIR" "$OUT/head" core
"$KIT/build.sh" "$BASE" "$OUT/base" ios  && "$KIT/build.sh" "$HEAD_DIR" "$OUT/head" ios
"$KIT/build.sh" "$BASE" "$OUT/base" start && "$KIT/build.sh" "$HEAD_DIR" "$OUT/head" start

python3 "$KIT/gate.py" scale control "$OUT/base" "$OUT/base" "$OUT/results" 40
python3 "$KIT/gate.py" scale compare "$OUT/base" "$OUT/head" "$OUT/results" 40

"$KIT/build.sh" "$BASE" "$OUT/base" text && "$KIT/build.sh" "$HEAD_DIR" "$OUT/head" text
SIM=<id> python3 "$KIT/gate.py" text control "$OUT/base" "$OUT/base" "$OUT/results" 40
SIM=<id> python3 "$KIT/gate.py" text prove   "$OUT/base" "$OUT/base" "$OUT/results" 40
SIM=<id> python3 "$KIT/gate.py" text compare "$OUT/base" "$OUT/head" "$OUT/results" 40
```

Then the same with `perf`, and with `ios` and `start` and `SIM=<id of a booted simulator>`. `start` and `scroll` take 12 pairs, the others 40. Run them alone on the
machine, one after the other. A second run needs a new results folder; the script never writes over one.

`gatecheck.sh` checks both checkouts, builds and starts each program once, and prints row counts and exit codes, never a time. `gatecheck.sh build
android` builds the release APK that `android/scroll.sh` needs. It names one commit of this kit and refuses another.

Style order (#688): `node style-order/run.mjs <clone> <full commit of the new side>`. Its old side is fixed in the file. The whole 95 % range decides.

## Configuration

- Core: `cargo test --release` (fat LTO), one test thread, `MockHostConfig` as the host.
- iOS: `BakeNativeKitTests` in Release with the Rust library in release, on an arm64 simulator. Xcode's injected
  libraries are taken out of the test run. A simulator says nothing about the speed of a phone.
- `start`: `examples/norrow` and `examples/norrow/react` in `benchmarks/ios-device`, Release, with the page source of `31b367050` on both sides.
  The method is that of `benchmarks/pr475` on `test/475-bench-2`.
- `scroll`: the coin lists of `benchmarks/apps/bake-native` in `benchmarks/ios-device`, Release. `scroll_patch.py` adds the
  same counters to both sides; the build script takes them out again.
- `layout_scale.rs` writes `doc.dpr`, which is right for `main` and `31b367050`. A commit with
  `Doc::set_device_scale` (#498) needs that call in the timed line on its side.

## What each number means

All numbers are nanoseconds, start-up is in milliseconds. Lower is better.

| Program | Row | One sample |
| --- | --- | --- |
| `scale` | `<scale>x first` | first commit of a scroll view with 24 rows of 1 to 4 texts |
| | `<scale>x text_update` | one text update in a box of fixed size, on the direct path: `set_text`, which writes to the host itself, and its commit. Not the cost of a commit |
| | `<scale>x text_layout` | one text update that changes the size of its box: `set_text`, and the commit that lays the text and its row out again |
| | `<scale>x padding` | commit after the padding of one row changed, so layout runs |
| | `<scale>x scroll` | the scroll offset changes, and the commit moves a box that follows an anchor in the list |
| `perf` | the five rows of `bake-core/src/doc/perf.rs` | median per operation, printed by the test itself |
| `ios` | `all` | background write straight to the host on 40 paragraphs of five texts: `set_style` writes it, and the commit after it has nothing left to do. Not the cost of a commit |
| | `one` | the same on one paragraph; 400 writes are timed together, the number is per write |
| | `flex` | commit after the width of nested flex boxes with 24 texts changed |
| `text` | `repaint` | 40 paragraphs of five texts get another class, which changes only the color of the text: the class changes and their commit |
| | `relayout` | the same with a class that changes the font size, so each paragraph has another number of lines |
| `boxes` | `inline` | another background on 200 boxes inside text, each with a color per side and round corners: one commit, and the drawing of the 40 paragraphs in a window. Its limit is 1 ms, not 3 % |
| | `inline-plain` | the same 200 boxes without a border and with square corners |
| | `mount` | 1,000 plain boxes in a new document, no border and no radius: the nodes are made, and the first commit lays them out and gives them views |
| | `change` | another background on one of the 1,000, which `set_style` hands to the host at once, and the commit after it, which has nothing left to do (0 host calls); 400 are timed together, the number is per change |
| `start` | `<renderer> firstCommitMs` | the host's own time of the first commit, one cold start |
| | `<renderer> processHydratedMs` | age of the process when the app can be used, one cold start |
| `scroll` | `<renderer> mainCpuMs` | CPU time of the main thread during one scroll |
| | `<renderer> commits` | commits JavaScript asked for in that time |
| | `<renderer> hostCalls` | writes to the host in those commits |

`scale` takes the p50 of 1,000 samples. A sample of `first` and `padding` is one commit; the change before it is not
timed. One `text_update`, `text_layout` or `scroll` is too short for the clock (steps of about 42 ns), so a sample is 1,000
(`text_update`) or 20 changes with their commits, and the number is per change. Each change has another value than the one before. The
program refuses the row if one of them wrote nothing to the host. For `scroll` and
`text_layout` only the writes of the commit count, for `text_update` those of `set_text` and the commit. In
`text_layout` the box must also have another width after each commit. Its two texts are measured once and then come from
the cache of the core, so the row times layout, not the measuring of fonts. A scroll without an
anchored box gives the core nothing to do, so there is no time to compare for it.

`ios` takes the median of 4,000 samples (`one`: 400). `text` takes the median of 400 and has the rules in [RULES-738-TEXT.md](RULES-738-TEXT.md). Drawing is not in its rows. `boxes` takes the median of 400 (`mount`: 100, each in a new document). It is for #1017, has the rules in [RULES-1017.md](RULES-1017.md), and knows only
commits since #907. The hand-over to the system's compositor is in none of its rows.

A scroll is 480 steps of a timer with 60 steps a second: 9,600 points down, one second of rest and back, while four
visible prices change 20 times a second. The offsets are the same in every run. **It shows whether we do more work per
scroll. It says nothing about dropped frames:** a program moves the list, not a finger, and a simulator draws other than
a phone. `scroll prove` runs one build against itself with 1 ms of extra main-thread work per step on one side; it runs
before the control and has to show about 480 ms more. The prices follow the clock, so the number of commits can differ by a few between two runs of one build.

## What each row measures

The report names it for each row (#738).

| Rows | Measures | Taken from each side | The same on both sides |
| --- | --- | --- | --- |
| `scale`, `perf` | the Rust core alone, with a mock host | core | the scenes |
| `ios` `all`, `one`, `flex`, `boxes`, `text` | host and core: Swift calls the C interface; no JavaScript, no compiler, no page | core, iOS host | the test program |
| `start` `firstCommitMs` | host and core: the first commit after the first-screen snapshot was read. The snapshot is made by that side's compiler, so its content is not the host's alone | core, iOS host, compiler | the page source, that of `31b367050`, and the bench app's code |
| `start` `processHydratedMs` | the whole version | core, iOS host, runtime, renderer, compiler | the page source and the bench app's code |
| `scroll` `mainCpuMs`, `commits`, `hostCalls` | the whole version | core, iOS host, runtime, renderer, compiler | the page source, that of `31b367050`, and the scripted scroll |
| Android scrolling (`android/`) | the whole version | core, Android host, runtime, renderer, compiler | the page source, that of `31b367050` |

**One page only.** `scroll` has the React list alone: the Octane list builds on neither side, because a whole signal as `style` is refused (#562). The
APK for Android has only `react/coin-list` (`--only coin-list`): the old commit cannot build another page of that app (`pretext`, repaired in #500).

**What may differ.** `perf` runs the four tests of the old commit by name; a later version has more. `scroll.sh` refuses other release settings of the
Android app, but not another `minSdk`: it is 29 on the old side and 28 since #869, and the report says so.

**Pages.** `build.sh` puts the page source of `31b367050` into both sides for `start` and `scroll`, and takes it out again. The new side's Norrow
page in React has `fontSize: 14` written on some texts (#630, in #760), so that the default of `Text` can go away later (#576). While that default
is there, the old source needs no change. If #576 lands before the gate, build with `PAGES_FROM=own` and list the change in the report.

**The same page on both sides.** `start` stops with "CANNOT ANSWER" when `viewsBeforeHermes` or `adoptedNodes` differ between the sides. The first
pair leaves one picture for each side and page in the results folder. A reader looks at them.

## Android scrolling

`android/scroll.sh` prints its arguments when it gets none. It has three steps, each with a window of its own: `work` times nothing and proves that
each build gives the same result twice, that both do the same work, and that the device can be read; `control` is the old side against itself;
`change` is the comparison, and takes only a control of the same old build, `fling.jar`, device and scripts, on the same boot and at most 2 hours
after the control ended. The limits are those of #738 and are in `android/judge.mjs`.

**The folder of a step stays on the machine that made it.** Its file `identity` holds the phone's `android_id` and fingerprint. A report or an
issue gets only the hashes and the Android version.

The two rows of work are judged one by one and never added up, because the threads overlap. The report has to say:

- it is the whole version, not the host alone;
- which fields were read, and how many frames had a flag and are not in the work times;
- work outside a frame is not measured, and on an emulator the row of the render thread says little about a phone;
- the page changes about a tenth of its visible prices once a second, so a frame can also come from a price and not from the list.

## Web style, React and Octane

`web-style/run.mjs <old checkout> <new checkout> <results> <pairs> first`, then the same with `compare`. It runs the web bench of #763 at `60de148a1` in
Chromium, for React and Octane, unchanged but for the number of pairs, and judges them by the rule below. That bench has rules of its own (24 pairs, another
95 % range); they do not count here. `first` times the old side (`33c8c67f6`) against itself and gives the number of pairs, for both renderers together.
`compare` has its own control in each pair, and takes only a number that a `first` run has used. The bench knows 12, 24, 36 and 48 pairs: a number between
them is raised to the next one. Each checkout bundles its own sources with its own compiler, so the change is that of both. The eight kinds of style object
are the same as in the bench before. A crash ends the run. Each time is for 1,000 views, so the report also gives the difference in µs for one view.
React's `flex` has the limit 0.3 µs for one view: at or below it with the whole 95 % range is "ok", all of it above is "ABOVE 0.3 µs", between is "CANNOT ANSWER (range
crosses 0.3 µs)". Its control still counts in %. Every other row, also Octane's `flex`, has 3 %.

## Reading the result

- A pair is one run of each side; the order alternates. A pair with a failed run or a missing row is dropped and
  named, also when the start did not take over the first-screen snapshot, and the script then ends with exit code 1. All other pairs count.
- The change is the median of the change within each pair. In brackets: the 95 % range from a bootstrap over the
  pairs with a fixed seed.
- The whole 95 % range decides. At 3 % or below: "ok". All of it above: "ABOVE 3 %". Between: "CANNOT ANSWER (range crosses 3 %)".
- If the range of the control is wider than 3 points, or leaves the 3 % on either side of 0, the row says "CANNOT ANSWER (control)".
- "CANNOT ANSWER" is a result of its own, never a pass.
- Start-up and the CPU time of a scroll also give the difference in milliseconds.
- **The control gives the number of pairs:** so many that half the width of its 95 % range is at most 1.5 points. `gate.py` and `judge.mjs` print it. With
  more pairs than before, the control is repeated. The number is written into #738 before the new version runs, and does not change after that.
- **A row that then still says "CANNOT ANSWER" gets one new, complete run,** control and comparison, with a larger number that is written down before it starts,
  in a new results folder. The pairs of the first run are not added, and the report has both results.
- Style order has its control in the same run. So its number comes from a first run with the old commit as both sides:
  `node style-order/run.mjs <clone> 21df253a08dd5a9be53ce1ac6da1450c59520432`.
- Android: missed frames and the longest gap have no 95 % range. They are judged by their fixed limits: for 12 pairs at most 10 more missed frames in total,
  and a longer longest gap in at most 8 pairs. With more pairs both limits grow in proportion.

Every run is kept in `<results>/<program>-<mode>.jsonl` with exit code, load and output.
