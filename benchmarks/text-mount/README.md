# The time of text: long lists, for #532 and #1008

#532 looks at each word of a text that wraps or is cut, to know whether one of them is wider than its box. These variants of
`examples/bench-scroll` measure what that costs. #1008 changes how Android breaks lines and uses the same pages. **The first mount of the long list is the number that counts. Scrolling is the second number.**

| Page | Rows | Each row | New work of #532 |
| --- | --- | --- | --- |
| `text-wrapped-*` | 1,000 | 2 to 4 lines, no word wider than the box | a look at each word, then the host's lines as before |
| `text-fits-*` | 500 | one line, cut, every word fits the box | a look at each word, then the host's cut as before |
| `text-address-*` | 500 | one line, cut, an address that is wider than the box | the core lays the line out in pieces and measures where to cut it |
| `text-wrapped-update` | 100 | the rows of `text-wrapped-*`; all texts change 60 times, each time to new words | for #1008: a text update |

`fits` and `address` are the two halves of the cut rows. They are reported apart. Every word is used once, so no size comes from a measure cache.
The page of a list is `90vh` high: with `100vh` it was 8 px taller than its root, and then a `List` does not scroll on Android (#1107).
`-mount` pages have all rows in the first screen. `-scroll` pages have them in a `List`, which mounts rows on the way.
The build stops when a row in a first screen does not get the rules of its classes (`classes.mjs`). Up to 9aeaa5dcb the rows of the `-scroll` pages had none: no padding, no line height, and no cut texts.

## Sides

One session with two builds. #1015 comes later, in a session with its own control: it has no commit on this `base` yet.

| Build | Commit | Is |
| --- | --- | --- |
| `base` | `7c69509a987ac8d90cf1c8e23f4c7b1666e22644` | `main`, the commit that is merged into #980 |
| `980` | `fc03aa884aacc5d62a562881289e1e07aae9e84f`, also in `HEAD_980` of `run-980-ios.sh` | `base` and #980 (#532), which measures only words that may be wider than the box |

Both have the same compiler, examples and bench app. #980 also changes how the components of the packages write `numberOfLines`. The
pages use plain `<text>` with CSS and never run that code, but it is in their bundle: with #980 it was 304 bytes longer at 2e728f6fa (780,076 to 780,380 bytes,
`text-wrapped-mount` for Android). Both builds must have equal first screens.
`build.sh` puts the same page and the same counters into each.

## The plan for #980

Written on 25 December 2026, before any run, and on 26 December for the two commits above and the limit of row 3. The audit agreed to the plan. **It goes before everything below that says something else.**

| | What | Pairs | Passes when |
| --- | --- | --- | --- |
| 1 | First mount of `address` on iOS, `base` against `980`, with its control | 20 | the whole 95 % range is at +3 % or below |
| 2 | The counts of all pages, for iOS and Android: `core.mjs count`, `mutations`, and on `980` `reach` | | At most 2 measures for a text, and 5 for `address` on a host without a call for the characters of a word. `reach`: a measure planted in the new code is seen once for each text |
| 3 | The core alone, release, no device: the layout of 1,000 `fits` and of 1,000 `wrapped` texts, with a host that answers from a fixed table | in its own kit | the added time for 1,000 texts is at most 1 % of the page's mount time on iOS, from the starts of `base`: [the formula](../core-row/980/rules.md) |
| 4 | The visit of an `address` that did not change, in the core alone: the page `address-visit` in the kit of row 3 | as in row 3 | no limit of its own: it goes into row 5 |
| 5 | Scrolling on iOS | | calculated: the rows with the values of 1 and 3, the visits with 4 for `address` and 3 for the others. At most 3 % |
| 6 | After #980 has landed, on Android: scroll of `address`, `main` before it against `main` with it. The same runs write down the first mount | from its control | the scroll's whole 95 % range is at +3 % or below. A mount above it goes to the audit |

- **Row 1 above 3 %, or a control that asks for more than 24 pairs:** the µs for each text go to the audit, and nobody changes code first. `run.py` prints them with a comparison.
- **Row 3 is strict for `fits`:** its page has 500 rows, not 1,000. If only this form fails, the number for 500 texts goes to the audit beside it.
- **20 pairs** give a clear answer with a chance of about 90 % when two runs of a pair differ by 2 % (standard deviation) and the change is 0.5 to 1 %. The number is fixed: there is no second control.
- Row 1 and the starts of `base` are one lease on the Mac mini: `run-980-ios.sh`. First `trial`, whose times do not count, then `row`, each with a new results folder.
  - Planned are 10 minutes for the trial and 19 for the row, with 25 % more than estimated. After 13 and 24 minutes no pair begins, and there is no result.
  - Its start: `cleaned.py wait`, the file that holds the merges, the quiet check, and `own.py`. `quiet.mjs` and `hold-merges.sh` come unchanged from `bench-mini/` at `8dc17a6424e4a7d7f5485344d9526261fdc41c48`;
    `cleaned.py` is that of `benchmarks/host-check/` at `fdabec19aaa4e1575b3588724964b9e798ee7da3`. `own.py` and `lib.mjs` are those of `913254386ba69e260fd74606fe518e40efc0e9fc`.
  - The owner's programs stand in two lists in `~/.bench-host`, and the two standing services in a third one, on the machine only. The result says which lists it used by their SHA-256. Without one of them nothing starts.
- **What runs beside a row:** `beside.mjs`, `host-processes.mjs` and `twice.py` of `cb7317ecc75cc1c9d279cf9e4707ad26d4e7b2f9`, with the parents of each mark, and `standing.mjs`. `run.py` looks after each pair and asks `cleaned.py` too.
  - A mark drops no pair. The verdict is made with all pairs and without the marked ones. If the two differ, if more than 15 % of the pairs are marked, or if load of ours ran, only the reason is printed.
  - **Two standing services** of the Mac mini ask `simctl` and `devicectl` every few seconds. Such a start is listed and counted and marks nothing, when its parent
    is proved and it only asks (`standing.mjs`). They stand in `~/.bench-host/standing-services.txt`, on the machine only. A mark keeps the names of its parents in the state file, the nearest first, and no line that is printed has them.
  - **The starts of `base`** (`run.py ... starts`): 8, with a look after each one. A marked start and the next one do not count, and after load no later one. 4 have to stay,
    else the row is closed. Only the smallest time counts, so leaving a start out never makes `main` look faster than it was. The audit fixed this on 26 December, before any number.
  - `LANES` and the filled `host-processes.txt` stay on the machine and go into no branch and no message.
  - **The list has to let the programs of the booted simulator through.** They run as our user, and some start only with an app: without a line for them they mark pairs. The trial shows it.

## Run

On a Mac with nothing else running. Needed: Python 3.9 or newer (that of Xcode is enough), Node, `xcodegen`, and for Android
a JDK, the SDK with the repository's NDK, and `adb` in `PATH`. The simulator is booted, and the Android device is on, before a run.

Two clean checkouts `base` and `980` in the folder where the commands run, each with `native/hermes/artifacts` (iOS and `android/arm64-v8a`),
`pnpm install` and `pnpm build`. The jar for the swipes, once:

```sh
git fetch origin keep/738-fling && mkdir -p fling && git archive d94d09280 tools/android-fling | tar -xf - -C fling
ANDROID_HOME=<sdk> sh fling/tools/android-fling/build.sh   # writes fling/tools/android-fling/fling.jar
```

```sh
kit=benchmarks/text-mount                     # in the checkout of this branch
python3 $kit/run_test.py
for side in base 980; do bash $kit/build.sh $side out/$side ios && bash $kit/build.sh $side out/$side android || break; done
for t in ios android; do   # expected: no output
  diff out/base/$t-screens.sha256 out/980/$t-screens.sha256
done

for side in base 980; do node $kit/core.mjs count $side && node $kit/core.mjs mutations $side && node $kit/core.mjs build $side out/$side || break; done
node $kit/core.mjs reach 980

export LANES=<file>                           # the lanes on this machine, see beside.mjs. Every kind needs it
export SIM=<simulator id>                     # iOS
export SERIAL=<adb serial> FLING_JAR=$PWD/fling/tools/android-fling/fling.jar    # Android
for kind in core-visit ios-mount android-mount; do python3 $kit/run.py $kind control out/base out/base results/980 12; done
for kind in ios-scroll android-scroll; do python3 $kit/run.py $kind starts out/base out/base results/main 8; done   # 8 starts of `main` for each page
TEXT_KINDS=address python3 $kit/run.py android-scroll control out/base out/base results/980 12
```

A trial comes first, in a folder of its own: each kind once with `control out/base out/base trial 2`. It shows that every run is valid, that the pictures are right and how long a pair takes. Its times do not count. If a run is invalid, that row stops there.

No run writes over an earlier one: after a run that broke off, take a new results folder.

The last line of each control gives the number of pairs. **Write it into #532 before the new side runs.** If it is above 12, repeat that control with
it in a new results folder. Then, with the same number of pairs as the control:

```sh
python3 $kit/run.py ios-mount compare out/base out/980 results/980 <pairs>       # and android-mount, core-visit
TEXT_KINDS=address python3 $kit/run.py android-scroll compare out/base out/980 results/980 <pairs>
node $kit/share.mjs ios wrapped results/main results/980 <f>                     # the calculated share
```

A later side with only new pieces, such as #1015, needs only `address`: a host lays out the two other texts. `run.py keep` takes the control over.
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
| texts in the List | the highest number that any counted start of `main` held, counted by the host |
| rows bound | the highest sum of any counted start. iOS: 19,200 points / row height. Android: from the list's position before and after each swipe |
| CPU time | the smallest of the counted starts, at least four, not the median |

**The limit is 3 %.** Above it, that page is timed on both sides on that target. The limit does not change.

A visit is what the core does with a text that did not change, in a commit with a layout. One bound row causes one visit of every text in the List.
All three pages have the row `core-visit`: `settle_narrow_text` in `host_apply.rs` runs for each of them, not only for `address`.

These counts have to hold on every side before a calculated number is used (`core.mjs count`):

1. A row that is mounted alone has the same host calls as one of a full page, also with an empty word cache. No call is about another row.
   A full page also measures the texts of its other rows, once each. They count as `others`, not as sizes that all rows share.
2. A scroll step that brings no row makes no call, visits no node and has no layout. So it visits no text on any side.

`core.mjs mutations` shows that count 1 catches one more host call for a row mounted alone, and count 2 one more measure in each scroll step.

**Drawing.** Android replays the draw commands of a row in each frame of a scroll, without a host call. Read from the code, for one row:

| Page | `main` | `980` |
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
| all mounts, and `address` scrolled on Android | "ok": the whole 95 % range at +3 % or below | the limit stays, and the number goes to #532 |
| calculated scrolls: `wrapped` and `fits` on both targets, `address` on iOS | at most 3 % | that page is timed on both sides |
| `COUNT mount` and `COUNT bind`, measures of one text, for each `host` | `base` 1. `980` at most 2, and at most 5 for `address` with `host=Whole`. The test checks it | no time counts: the reason comes first |
| `COUNT mount`, shared | `980` has "W" beside those of `base`, and "…" for `address`: once for each font | read why before a time counts |
| `COUNT mount`, pieces | 0 on `base`. On `980` 0, 0 and 2 for `address` | the draw commands above are wrong: count again |
| `COUNT bind` | no more calls than the mount: f = 1 | the higher number goes into the limit as f |
| `core.mjs reach 980` | `PLANTED`: 0 of 12 without the measure and 12 of 12 with it, for each page and host. The core row: 1,000 more measures for `fits` and for `wrapped` | the rows do not time the new code: repair them first |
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
- `run.py`'s looks, `run-980-ios.sh` and the plan above have not been run yet.
- `core-visit` runs on the Mac's own processor. The simulator and an arm64 emulator on that Mac use the same one, a phone does not.
- `texts` counts the text views the host has made. If a List made one again, the number is too high, which counts against us.
- The Rust counts, the times and the builds have not been run yet. `rows.test.ts` checks the number of lines with estimated letter widths; the pictures decide.
