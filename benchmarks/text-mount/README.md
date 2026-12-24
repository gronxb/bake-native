# The time of text: long lists, for #532 and #1008

#532 measures the longest words of a text that wraps or is cut, to know whether one of them is wider than its box. These variants of
`examples/bench-scroll` measure what that costs. #1008 changes how Android breaks lines and uses the same pages. **The first mount of the long list is the number that counts. Scrolling is the second number.**

| Page | Rows | Each row | New work of #532 |
| --- | --- | --- | --- |
| `text-wrapped-*` | 1,000 | 2 to 4 lines, no word wider than the box | word measures, then the host's lines as before |
| `text-fits-*` | 500 | one line, cut, every word fits the box | word measures, then the host's cut as before |
| `text-address-*` | 500 | one line, cut, an address that is wider than the box | word measures, and the core lays the line out in pieces |
| `text-wrapped-update` | 100 | the rows of `text-wrapped-*`; all texts change 60 times, each time to new words | for #1008: a text update |

`fits` and `address` are the two halves of the cut rows. They are reported apart. Every word is used once, so no size comes from a measure cache.
The page of a list is `90vh` high: with `100vh` it was 8 px taller than its root, and then a `List` does not scroll on Android (#1107).
`-mount` pages have all rows in the first screen. `-scroll` pages have them in a `List`, which mounts rows on the way.

## Sides

One session with three builds. The control of `base` counts for both comparisons.

| Build | Commit | Is |
| --- | --- | --- |
| `base` | `af09a86c1ef603e22a3a3087557aeddc1e603676` | `main` at 4617487fa joined with #1060 |
| `980` | `2e728f6fa768d9cfbdb34ff291ed980ab08e6e2f` | `base` and #980 (#532) |
| `1015` | `5dec737d8734a2402624de622c4427543888febd` | `980` and #1015. It is compared with `base`: the whole range counts |

When #1060 is on `main`, `base` may be that commit instead, if both have the same tree (`git rev-parse <commit>^{tree}`).

All three have the same compiler, examples and bench app. #980 also changes how the components of the packages write `numberOfLines`. The
pages use plain `<text>` with CSS and never run that code, but it is in their bundle: with #980 it is 304 bytes longer (780,076 to 780,380 bytes,
`text-wrapped-mount` for Android). So `980` and `1015` must have equal page files, and all three builds must have equal first screens.
`build.sh` puts the same page and the same counters into each.

## Run

On a Mac with nothing else running. Needed: Python 3.9 or newer (that of Xcode is enough), Node, `xcodegen`, and for Android
a JDK, the SDK with the repository's NDK, and `adb` in `PATH`. The simulator is booted, and the Android device is on, before a run.

Three clean checkouts `base`, `980` and `1015` in the folder where the commands run, each with `native/hermes/artifacts` (iOS and `android/arm64-v8a`),
`pnpm install` and `pnpm build`. The jar for the swipes, once:

```sh
git fetch origin keep/738-fling && mkdir -p fling && git archive d94d09280 tools/android-fling | tar -xf - -C fling
ANDROID_HOME=<sdk> sh fling/tools/android-fling/build.sh   # writes fling/tools/android-fling/fling.jar
```

```sh
kit=benchmarks/text-mount                     # in the checkout of this branch
python3 $kit/run_test.py
for side in base 980 1015; do bash $kit/build.sh $side out/$side ios && bash $kit/build.sh $side out/$side android || break; done
for t in ios android; do   # expected: no output
  diff out/980/$t-pages.sha256 out/1015/$t-pages.sha256
  for side in 980 1015; do diff out/base/$t-screens.sha256 out/$side/$t-screens.sha256; done
done

for side in base 980 1015; do node $kit/core.mjs count $side && node $kit/core.mjs mutations $side && node $kit/core.mjs build $side out/$side || break; done

export SIM=<simulator id>                     # iOS
export SERIAL=<adb serial> FLING_JAR=$PWD/fling/tools/android-fling/fling.jar    # Android
for kind in core-visit ios-mount android-mount; do python3 $kit/run.py $kind control out/base out/base results/980 12; done
for kind in ios-scroll android-scroll; do python3 $kit/run.py $kind control out/base out/base results/main 2; done   # 4 starts of `main` for each page
TEXT_KINDS=address python3 $kit/run.py android-scroll control out/base out/base results/980 12
```

A trial comes first, in a folder of its own: each kind once with `control out/base out/base trial 2`. It shows that every run is valid, that the pictures are right and how long a pair takes. Its times do not count. If a run is invalid, that row stops there.

No run writes over an earlier one: after a run that broke off, take a new results folder.

The last line of each control gives the number of pairs. **Write it into #532 before the new side runs.** If it is above 12, repeat that control with
it in a new results folder. Then, with the same number of pairs as the control:

```sh
TEXT_KINDS=address python3 $kit/run.py keep results/980 results/1015              # the controls, with the rows of `address` only
python3 $kit/run.py ios-mount compare out/base out/980 results/980 <pairs>       # and android-mount, core-visit
TEXT_KINDS=address python3 $kit/run.py ios-mount compare out/base out/1015 results/1015 <pairs>    # and android-mount, core-visit
for side in 980 1015; do TEXT_KINDS=address python3 $kit/run.py android-scroll compare out/base out/$side results/$side <pairs>; done
node $kit/share.mjs ios wrapped results/main results/980 <f>                     # the calculated share
```

`1015` needs only `address`: a host lays out the two other texts, so they have no pieces and run the same work as `980`.
`android-update` is for #1008 only.

Hold the Android display at 60 Hz: the run stops at another rate.

## What the numbers are

| Kind | Row | Is |
| --- | --- | --- |
| `core-visit` | `visitNs`, `stepNs` | the Rust core alone, in a release build with a recording host: one text that did not change in a commit with a layout, and that commit with 20 rows |
| `ios-mount`, `android-mount` | `firstCommitMs` | the host's own time of the first commit: styles, layout with all text measures, and the views. A new process each time |
| `android-update` | `updateMs` | CPU time of the main thread for one update of all 100 texts: the mean of 60. The run stops when the last text is not on the screen |
| `ios-scroll` | `mainCpuMs` | CPU time of the main thread in the gate's scroll: 480 steps, 9,600 points down and 9,600 back. The line also has the `texts` of the List |
| `android-scroll` | `mainCpuMs` | CPU time of the main thread in 8 swipes, each until 800 ms after the lift. The line also has the `rows` that each swipe passed and the `texts` of the List |

## Scrolling

Except for `address` on Android, a scroll is not timed on both sides. Its added share is **calculated from the mount row** and is never called measured:

    (added time of a mounted row x f + added time of a visit x texts in the List) x rows bound / CPU time of the scroll on `main`

| Value | Is |
| --- | --- |
| added time of a mounted row | upper end of the 95 % range of the mount difference / rows of the page |
| f | host calls of a slot that is bound to another row / calls of a fresh mount, from `COUNT bind`; at least 1 |
| added time of a visit | upper end of the 95 % range of (PR - `main`) for one text, from `core-visit`. Below 0 it counts as 0 |
| texts in the List | the highest number that any of the four starts of `main` held, counted by the host |
| rows bound | the highest sum of any of the four starts. iOS: 19,200 points / row height. Android: from the list's position before and after each swipe |
| CPU time | the smallest of the four starts, not the median |

**The limit is 3 %.** Above it, that page is timed on both sides on that target. The limit does not change.

A visit is what the core does with a text that did not change, in a commit with a layout. One bound row causes one visit of every text in the List.
All three pages have the row `core-visit`: `settle_narrow_text` in `host_apply.rs` runs for each of them, not only for `address`.

These counts have to hold on every side before a calculated number is used (`core.mjs count`):

1. A row that is mounted alone has the same host calls as one of a full page, also with an empty word cache. No call is about another row.
2. A scroll step that brings no row makes no call, visits no node and has no layout. So it visits no text on any side.

`core.mjs mutations` shows that count 1 catches one more host call for a row mounted alone, and count 2 one more measure in each scroll step.

**Drawing.** Android replays the draw commands of a row in each frame of a scroll, without a host call. Read from the code, for one row:

| Page | `main` | `980` and `1015` |
| --- | --- | --- |
| `wrapped`, `fits` | `drawMultiLineLayout` | the same code |
| `address` | save, clip, `drawText`, restore = 4 | save, clip, `drawTextRun` for the text and for the "…", restore = 5 |

So **`address` is timed on both sides on Android**. iOS draws a label once into its layer after a change, and a scroll moves the layer: no draw command per frame on either side.

**When a control cannot answer:** without an answer from `core-visit control`, `address` is timed on both sides on iOS too. If the control of
`android-mount` asks for more than 24 pairs, that is reported before the comparison starts, and the choice is between counting instructions and the long run.

## Expected result

Written down before any run. The pairs, the 95 % range and the words "ok", "ABOVE 3 %" and "CANNOT ANSWER" are those of [the gate](../gate/README.md).

| Rows | Expected | When it is not so |
| --- | --- | --- |
| all mounts, and `address` scrolled on Android | "ok": the whole 95 % range at +3 % or below | the limit stays. Then #980 has to skip the word measures where the longest word surely fits |
| calculated scrolls: `wrapped` and `fits` on both targets, `address` on iOS | at most 3 % | that page is timed on both sides |
| `COUNT mount`, measures of row 11 (three texts) | `base` 1, 1, 1. `980` and `1015` 9, 9 (the text and its 8 longest words) and for `address` at least 1 | read why before a time counts |
| `COUNT mount`, pieces | 0 on `base`. On the others 0, 0 and 2 for `address` | the draw commands above are wrong: count again |
| `COUNT bind` | no more calls than the mount: f = 1 | the higher number goes into the limit as f |
| `core.mjs mutations` | each fault is caught by its own count and by no other | the count proves nothing: repair it first |
| #1008 (its own session): `text-wrapped-mount`, `text-wrapped-update`, `text-wrapped-scroll` | "ok": the whole 95 % range at +3 % or below | the limit stays, and the number goes into #1008 |
| dropped pairs | none | read the reason in the `.jsonl` file first. A dropped pair is not a time |
| pictures of the first pair, `wrapped` | 2 to 4 lines in each row, the same on both sides | the page is wrong: no result |
| pictures of the first pair, `fits` and `address` | one line that ends in "…" in each row | the page is wrong: no result |

On iOS an address may be cut at another character on the two sides: that is the fix of #532.

A run stops with "CANNOT ANSWER" when a page mounts another number of views in two runs. It drops the pair when the first screen has not all rows, when
the first-screen snapshot was not taken over (iOS), or when the list mounted no row during the scroll (iOS).

## Limits

- `firstCommitMs` has the making of the views in it. So it says how much slower the list gets, not how much slower measuring gets.
- A simulator and an emulator, not a phone. No dropped frames are judged here.
- `core-visit` runs on the Mac's own processor. The simulator and an arm64 emulator on that Mac use the same one, a phone does not.
- `texts` counts the text views the host has made. If a List made one again, the number is too high, which counts against us.
- The Rust counts, the times and the builds have not been run yet. `rows.test.ts` checks the number of lines with estimated letter widths; the pictures decide.
