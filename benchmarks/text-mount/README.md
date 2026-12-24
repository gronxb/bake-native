# The time of text: long lists, for #532 and #1008

#532 measures the longest words of a text that wraps or is cut, to know whether one of them is wider than its box. These variants of
`examples/bench-scroll` measure what that costs. #1008 changes how Android breaks lines and uses the same pages. **The first mount of the long list is the number that counts. Scrolling is the second number.**

| Page | Rows | Each row | New work of #532 |
| --- | --- | --- | --- |
| `text-wrapped-*` | 1,000 | 2 to 4 lines, no word wider than the box | word measures, then the host's lines as before |
| `text-fits-*` | 500 | one line, cut, every word fits the box | word measures, then the host's cut as before |
| `text-address-*` | 500 | one line, cut, an address that is wider than the box | word measures, and the core lays the line out |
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

export SIM=<simulator id>                     # iOS
export SERIAL=<adb serial> FLING_JAR=$PWD/fling/tools/android-fling/fling.jar    # Android
for kind in ios-mount ios-scroll android-mount android-scroll; do
  python3 $kit/run.py $kind control out/base out/base results/980 12
done
```

A trial comes first, in a folder of its own: each kind once with `control out/base out/base trial 2`. It shows that every run is valid, that the pictures are right and how long a pair takes. Its times do not count. If a run is invalid, that row stops there.

No run writes over an earlier one: after a run that broke off, take a new results folder.

The last line of each control gives the number of pairs. **Write it into #532 before the new side runs.** If it is above 12, repeat that control with
it in a new results folder. Then, with the same number of pairs as the control:

```sh
mkdir -p results/1015 && cp results/980/*-control.json results/1015/    # no run writes over another one
for side in 980 1015; do python3 $kit/run.py ios-mount compare out/base out/$side results/$side <pairs>; done
```

The other kinds in the same way. `android-update` is for #1008 only.

Hold the Android display at 60 Hz: the run stops at another rate.

## What the numbers are

| Kind | Row | Is |
| --- | --- | --- |
| `ios-mount`, `android-mount` | `firstCommitMs` | the host's own time of the first commit: styles, layout with all text measures, and the views. A new process each time |
| `android-update` | `updateMs` | CPU time of the main thread for one update of all 100 texts: the mean of 60. The run stops when the last text is not on the screen |
| `ios-scroll` | `mainCpuMs` | CPU time of the main thread in the gate's scroll: 480 steps, 9,600 points down and back |
| `android-scroll` | `mainCpuMs` | CPU time of the main thread in 8 swipes, each until 800 ms after the lift |

## Expected result

Written down before any run. The pairs, the 95 % range and the words "ok", "ABOVE 3 %" and "CANNOT ANSWER" are those of [the gate](../gate/README.md).

| Rows | Expected | When it is not so |
| --- | --- | --- |
| all 12 (3 texts, 2 targets, mount and scroll) | "ok": the whole 95 % range at +3 % or below | the limit stays. Then #980 has to skip the word measures where the longest word surely fits |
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
- Nothing here has been built or run yet. `rows.test.ts` checks the number of lines with estimated letter widths; the pictures decide.
