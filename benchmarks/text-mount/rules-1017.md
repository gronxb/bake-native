# #1017 against main: time of boxes without a border on Android

Written before the first run. Nothing has been built or run yet.

**Draft of 2026-12-25 for the audit.** The first section below is the plan that holds. Where it differs from the text after it, the text after it is out of date.

## The plan of 2026-12-25

- **Old side:** `f1c8ef630f7fd86db8ec474ec03689b785ab753a`, the `main` inside the new side. **New side:** `e0eb7d13a511646bab46d07414f2c28d84cb4df5`, the head that lands.
- **Program:** `rounds.mjs` with the rules of [rules-514.md](rules-514.md): rounds of `main`, `main` and new, one boot for each lease, and the three kinds of what runs beside a row.

| Row | How it is decided |
| --- | --- |
| `text-boxes-update` | time, 48 rounds in 2 leases |
| `text-boxes-mount` | time, 150 rounds in 1 lease |
| `text-spans-update` | counts only, no time |

- **A trial of `main` alone comes first.** The rounds above were calculated from the text pages of #1008, so the trial checks the spread and the seconds of a run on these pages.
  - `trial-boxes.mjs run <out of main> <results>`: 12 starts of each page, a new process each time, the two pages in turn. Its times count for no row.
  - It gives the fewest rounds with a chance of at least 90 % that a row without a difference says "ok". They are never below the ones in the table, which stay when they are enough.
  - The leases are the fewest that hold these rounds: 32 minutes of rounds in each. More than 3 leases for a row go back to the audit.
  - What ran beside it has the three kinds of [rules-514.md](rules-514.md). When a start is marked, the larger number of rounds of the two answers holds.
  - The rounds and leases go into this file and into the plan before the first lease.
- **Limit:** the whole 95 % range at +3 % or below.
- **Open, before the first lease:**
  - The planted side: its code is written, its two page times come from the trial (see below).
  - The rounds and leases that the trial gives.

### The planted side

- **Base:** `main` `f1c8ef630f7fd86db8ec474ec03689b785ab753a`, because it is compared with the mean of the two `main` runs of its round. On the new side it would also contain the cost of #1017.
- **Size:** 10 % of the page's time on `main`, for each of the two timed pages its own: the median `firstCommitMs` of `text-boxes-mount` and the median `updateMs` of `text-boxes-update` in the trial of `main`.
  Both are written into the code before the planted build and do not change after it.
- **Place:** the paint of a plain view (`AndroidBatchRegistry.applyPaint`). The boxes of both pages are plain views, there is no box in a text. The work finds them by their color.
- **Kind:** CPU time of the thread that paints, no sleep. Every 50th box pays for 50, so that reading the clock adds little.
- **Assumed, not counted:** each box is painted once in the first commit and once in each update.
- **Seen when:** its middle is between +7 % and +13 % in each lease, and its whole range over all rounds is above +3 %. Otherwise the row says CANNOT ANSWER.

| Page | Time on `main` in the trial | Planted for the page |
| --- | --- | --- |
| `text-boxes-mount` | not known yet | 10 % of it |
| `text-boxes-update` | not known yet | 10 % of it, in each update |

Code: `f735779f59e9f89e05b00eaf3d5c20de9ca5e2b5`, not compiled yet. Both times are 0 in it, and a box page then stops with an error. **SHA with the two times: not known yet.** It never lands.

## The text of before

- **Old side:** `3e9004891cee367e7783e73a72c8de45d64ddba8` (`main`, the base of #1017).
- **New side:** `5d179f16c7274c9276907d6f7457a94897ac6e31` (#1017 with `main`).
- **Rows that decide:**

| Row | Is |
| --- | --- |
| `text-boxes-mount firstCommitMs` | the host's own time of the first commit with 1,000 plain boxes |
| `text-boxes-update updateMs` | main thread, one new background for all 1,000 boxes: script, commit and the recording of the paint. All boxes are on the screen |
| `text-spans-update updateMs` | the same for 200 boxes in text without border and corners |

- **Limit:** the whole 95 % range at +3 % or below, in each of the three rows.
- **Also reported, for each row:** the difference in ms with its 95 % range, the median of the pairs. It decides nothing. It is there because the whole main-thread time makes a small cost look smaller as a percentage.
- **First, the control:** old side against old side, 12 pairs, for `android-mount` and `android-update`. It is good when its 95 % range is at most 3 points wide and stays within -3 % and +3 %. Otherwise the row says CANNOT ANSWER.
- **Number of pairs:** the last line of each control gives it. If it is above 12, the control is repeated with that number in a new results folder. The numbers go here **before the new side runs**, and do not change after that:

| Kind | Pairs |
| --- | --- |
| `android-mount` | not known yet |
| `android-update` | not known yet |

- Place: the API 34 emulator of the run for #1008, one device and one boot for control and comparison, the display at 60 Hz, nothing else running on the machine.
- Before the control, a trial of 2 pairs of each kind in a folder of its own. It only shows that the kit works and that the pictures are right. Its numbers do not count.
- **Pictures of the first pair:** `text-boxes-mount`: 28 rows of small boxes in blue, `rgb(0, 80, 160)`, none cut by the screen. The two update pages: "step 60 of 60", and all boxes in pink, `rgb(240, 80, 160)`. `text-spans-update`: 20 lines with a colored bar of 10 boxes behind the letters.
- **Invalid, and no result:** a reboot or another device between control and comparison; another build or other work on the machine during a run; a different number of pairs or another APK than in the control; pictures that are not as above, or that differ between the two sides.
- **Every update is painted:** each has a color that no other has, also the first. A run with fewer than 60 frames for the 60 updates stops with an error, and its pair is dropped. The trial also has to show about the same number of `frames=` on both sides.
- A dropped pair is named with its reason and is not a time. "CANNOT ANSWER" is not a pass.

## Commands

In a folder with two clean checkouts, `base1017` and `head1017`, prepared as in [README.md](README.md), and `SERIAL` and `FLING_JAR` set as there:

```sh
kit=benchmarks/text-mount                     # in the checkout of this branch
python3 $kit/run_test.py
export TEXT_PAGES="text-boxes-mount text-boxes-update text-spans-update" TEXT_KINDS="boxes spans"
for side in base1017 head1017; do bash $kit/build.sh $side out/$side android || break; done
diff out/base1017/android-pages.sha256 out/head1017/android-pages.sha256   # expected: no output
mkdir -p results-1017 && shasum -a 256 out/*1017/text.apk | tee results-1017/apks.sha256   # expected: two different sums

for kind in android-mount android-update; do python3 $kit/run.py $kind control out/base1017 out/base1017 trial-1017 2; done     # look at the pictures
for kind in android-mount android-update; do python3 $kit/run.py $kind control out/base1017 out/base1017 results-1017 12; done
# write the pairs into the table above, then with these numbers:
python3 $kit/run.py android-mount compare out/base1017 out/head1017 results-1017 <pairs>
python3 $kit/run.py android-update compare out/base1017 out/head1017 results-1017 <pairs>
shasum -c -a 256 results-1017/apks.sha256
```

## Limits

- The two update rows count the whole main-thread time of an update, so a cost in the paint alone shows smaller there.
- `updateMs` has no work of the render thread. #1017 gives it nothing new for these boxes: the same draw calls.
- An emulator, not a phone. A border with a color per side is in no row.
