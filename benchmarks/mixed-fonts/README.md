# The time of #970: paragraphs with two fonts on iOS

Since #970 the core sends iOS the placed pieces of a paragraph whose parts differ in font, and Core Text draws them instead of `UILabel`.
This bench says what that costs, for 100 paragraphs of two to three lines with three parts each.

## Sides

- old: `da26dcdde665d179c1f0e61b2754c2f98f6c3fae` (#1015, with #980 and `main` `a29a8db1a`)
- new: `94897f5b6f0d8f26aab213f43bfe6af329ee2d21` (the same with #970)

They differ in the lines of #970 alone.

## Run

On a Mac with nothing else running. Needed: Python 3.9 or newer (that of Xcode is enough) and a booted simulator. Two clean checkouts `old`
and `new` in the folder where the commands run, each with `native/hermes/artifacts`.

```sh
kit=benchmarks/gate                 # in the checkout of this branch
export BENCH_SWIFT=$PWD/benchmarks/mixed-fonts/FullCommitBench.swift SIM=<simulator id>
xcrun simctl list devices booted | grep "$SIM"   # expected: one line. Without it each pair is dropped
bash $kit/build.sh old out/old ios
bash $kit/build.sh new out/new ios
python3 $kit/gate.py ios control out/old out/old results 20
python3 $kit/gate.py ios compare out/old out/new results 20
grep -o 'boldPieces.*Pieces:[0-9]*' results/ios-compare.jsonl | sort | uniq -c   # expected: 20 times 0, 0, 0 and 20 times 100, 100, 0
```

Before the first pair, `gate.py` compares both sides: every key of the test run file, the compiler and linker commands in the build logs, the Rust profile and flags.
Expected, as the last line of that part: `settings: the same on both sides`. With `SETTINGS DIFFER` it stops and measures nothing.
The scheme of the tests sets `MallocScribble=1`, which an app never has and which makes a commit slower. `build.sh` takes it out of the copy that runs, on both sides. Check:

```sh
grep -c MallocScribble out/old/ios/Build/Products/*.xctestrun out/new/ios/Build/Products/*.xctestrun   # expected: 0 and 0
```

No run writes over an earlier one: after a run that broke off, take a new results folder.

The last line of the control gives the number of pairs. If it is above 20, repeat the control with it in a new results folder, and use both for `compare`.

## Expected result

Written down before any run. The words "ok", "ABOVE 3 %" and "CANNOT ANSWER" are those of [the gate](../gate/README.md).

| Rows | Expected |
| --- | --- |
| 12: `bold`, `large` and `link`, each `Mount`, `MountDraw`, `Update`, `UpdateDraw` | "ok": the whole 95 % range at +3 % or below |
| dropped pairs | none |
| settings | the same on both sides |
| `boldPieces`, `largePieces`, `linkPieces` in the output of the runs (`results/ios-compare.jsonl`) | old 0, 0, 0; new 100, 100, 0 |

`Mount` and `Update` are the commit alone. With `Draw`, the drawing of all labels is in it too. `link` is another color in one font: #970 must not change it.
Other numbers of pieces mean that the bench did not time the change: no result.

## Limits

- A simulator, not a phone.
- Nothing here has been built or run yet.
