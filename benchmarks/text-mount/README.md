# The time of text: long lists, for #532 and #1008

#532 measures the longest words of a text that wraps or is cut, to know whether one of them is wider than its box. These variants of
`examples/bench-scroll` measure what that costs. #1008 changes how Android breaks lines and uses the same pages. **The first mount of the long list is the number that counts. Scrolling is the second number.**

| Page | Rows | Each row | New work of #532 |
| --- | --- | --- | --- |
| `text-wrapped-*` | 1,000 | 2 to 4 lines, no word wider than the box | word measures, then the host's lines as before |
| `text-fits-*` | 500 | one line, cut, every word fits the box | word measures, then the host's cut as before |
| `text-address-*` | 500 | one line, cut, an address that is wider than the box | word measures, and the core lays the line out |
| `text-wrapped-update` | 100 | the rows of `text-wrapped-*`; all texts change 60 times, each time to new words | for #1008: a text update |
| `text-kerned-*`, `text-repeated-*` | 1,000, or 100 for `-update` | two colors that change inside a word | the kerning between two colors, see [rules-kerning.md](rules-kerning.md) |
| `text-wrapped-keep` | 100 | the same, but only the digits at the start of each text change, so its width stays | for the "…" rules: a text update that moves nothing |

`fits` and `address` are the two halves of the cut rows. They are reported apart. Every word is used once, so no size comes from a measure cache.
`-mount` pages have all rows in the first screen. `-scroll` pages have them in a `List`, which mounts rows on the way.

## Sides

- old: #950 at `f67e60873c0db48f4046f7b63f633d7e62e60191`
- new: #532 at `e361b4e7f33fd6ce875e7a5f3246d3377b18a343`

For #1008 (`android-mount`, `android-update`, `android-scroll`):

- old: `main` at `d297aa706dde10bbc7c98c0f55efe1f6cb1304fe`, which has #950
- new: #1008 at `a4e5c2a4c1cfc78a68a65fe6b190fd901b871ca8`

Its rules, written before the first run: [rules-1008.md](rules-1008.md).

Both have the same compiler, examples and bench app. #532 also changes how the components of the packages write `numberOfLines`; these pages use
plain `<text>` with CSS, so their files must still be the same. `build.sh` puts the same page and the same counters into both.

## Run

On a Mac with nothing else running. Needed: Python 3.9 or newer (that of Xcode is enough), Node, `xcodegen`, and for Android
a JDK, the SDK with the repository's NDK, and `adb` in `PATH`. The simulator is booted, and the Android device is on, before a run.

Two clean checkouts `old` and `new` in the folder where the commands run, each with `native/hermes/artifacts` (iOS and `android/arm64-v8a`),
`pnpm install` and `pnpm build`. The jar for the swipes, once:

```sh
git fetch origin keep/738-fling && mkdir -p fling && git archive d94d09280 tools/android-fling | tar -xf - -C fling
ANDROID_HOME=<sdk> sh fling/tools/android-fling/build.sh   # writes fling/tools/android-fling/fling.jar
```

```sh
kit=benchmarks/text-mount                     # in the checkout of this branch
python3 $kit/run_test.py
for side in old new; do bash $kit/build.sh $side out/$side ios && bash $kit/build.sh $side out/$side android || break; done
diff out/old/ios-pages.sha256 out/new/ios-pages.sha256          # expected: no output
diff out/old/android-pages.sha256 out/new/android-pages.sha256  # expected: no output

export SIM=<simulator id>                     # iOS
export SERIAL=<adb serial> FLING_JAR=$PWD/fling/tools/android-fling/fling.jar    # Android
export LANES=<file>    # Android: the lanes on this machine, see beside.mjs
for kind in ios-mount ios-scroll android-mount android-scroll; do
  python3 $kit/run.py $kind control out/old out/old results 12
done
```

No run writes over an earlier one: after a run that broke off, take a new results folder.

The last line of each control gives the number of pairs. **Write it into #532 before the new side runs.** If it is above 12, repeat that control with
it in a new results folder. Then, with the same number and folder as the control:

```sh
python3 $kit/run.py ios-mount compare out/old out/new results <pairs>
```

For #1008, run the kinds `android-mount`, `android-update` and `android-scroll` in the same way.

Hold the Android display at 60 Hz: the run stops at another rate.

**No agent runs beside an Android row.** The row waits up to 10 minutes for the last one to end, and does not start otherwise. So start it detached, and end the turn that
started it. An agent that comes later marks its pair. `beside.mjs` looks before each side, so an agent that comes and goes between two looks can be missed.
Other programs of ours that are not on the list may use 2 % of a core each and 10 % together. Above that the start waits, and a pair is marked. A build stops the start and makes the row void.

### A row in several leases of a device, for #514

`rounds.mjs` runs rounds of `main`, `main` and new, and in every second round a planted slowdown. `REMOUNT_BLOCKS` in `build.sh` is 1, 2 or 3 for 60, 120 or 180 remounts, the same for all sides.
`run.py android-remount` needs the same variable. The rules are in the last section of [rules-514.md](rules-514.md).

```sh
REMOUNT_BLOCKS=3 bash $kit/build.sh main out/main android
node $kit/trial.mjs run out/main results-trial          # 12 starts of both remount pages, about 15 minutes

cat >update.json <<'EOF'
{ "kind": "update", "page": "text-wrapped-update", "rounds": 48, "leases": 2,
  "sides": { "main": "out/main", "new": "out/new", "planted": "out/planted" } }
EOF
node $kit/rounds.mjs lease update.json 1 results-update # one boot. It prints no time
node $kit/rounds.mjs lease update.json 2 results-update # another boot, the same builds
node $kit/rounds.mjs judge update.json results-update   # refuses before the last lease has ended
```

## What the numbers are

| Kind | Row | Is |
| --- | --- | --- |
| `ios-mount`, `android-mount` | `firstCommitMs` | the host's own time of the first commit: styles, layout with all text measures, and the views. A new process each time |
| `android-update`, `android-keep` | `updateMs` | CPU time of the main thread for one update of all 100 texts: the mean of 60. The run stops when the last text is not on the screen |
| `ios-scroll` | `mainCpuMs` | CPU time of the main thread in the gate's scroll: 480 steps, 9,600 points down and back |
| `android-scroll` | `mainCpuMs` | CPU time of the main thread in 8 swipes, each until 800 ms after the lift |

## Expected result

Written down before any run. The pairs, the 95 % range and the words "ok", "ABOVE 3 %" and "CANNOT ANSWER" are those of [the gate](../gate/README.md).

| Rows | Expected | When it is not so |
| --- | --- | --- |
| all 12 (3 texts, 2 targets, mount and scroll) | "ok": the whole 95 % range at +3 % or below | the limit stays. Then #532 has to skip the word measures where the longest word surely fits |
| for #1008: `text-wrapped-mount`, `text-wrapped-update`, `text-wrapped-scroll` | "ok": the whole 95 % range at +3 % or below | the limit stays, and the number goes into #1008 |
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
