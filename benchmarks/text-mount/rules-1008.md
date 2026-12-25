# #1008 against main: time of wrapped text on Android

Written before the first run. Nothing has been built or run yet.

- **Old side:** `d297aa706dde10bbc7c98c0f55efe1f6cb1304fe` (`main`, the base of #1008).
- **New side of `android-mount`:** `a4e5c2a4c1cfc78a68a65fe6b190fd901b871ca8` (the approved head of #1008, without #514).
- **New side of `android-update` and `android-scroll`:** `2a1c3fa8eba5e66142b8a220f519538c70909f65` (`keep/1008-with-514`), built as `17cd40cdb34393c982d95182c4aadfd88114fea0`: `git diff --stat` between the two names one file, a test.
  - Changed on 2026-12-25 from `a4e5c2a4c`, before any run of a new side in these two kinds. The old side, the pairs and the limits did not change.
  - Why: #514 lands in the same PR and changes how lines are broken and measured. What lands has to be what is measured.
  - The mount row ran before that. The two mount rows of `rules-514.md` on `keep/514-text-bench` compare `main` with the code that lands.
  - If a repair changes the product code again, the new side is named here again before a run starts, never after.
- **Program:** `benchmarks/text-mount`. The same page and the same counters on both sides; `diff` of the two `android-pages.sha256` prints nothing.
- **Rows that decide:** `text-wrapped-mount firstCommitMs`, `text-wrapped-update updateMs`, `text-wrapped-scroll mainCpuMs`.
- **Limit:** the whole 95 % range at +3 % or below, in each of the three rows.
- **First, the control:** old side against old side, 12 pairs, for `android-mount`, `android-update` and `android-scroll`. It is good when its 95 % range is at most 3 points wide and stays within -3 % and +3 %. Otherwise the row says CANNOT ANSWER.
- **Number of pairs:** the last line of each control gives it. If it is above 12, the control is repeated with that number in a new results folder.
- The numbers go here and into the PR text **before the new side runs**, and do not change after that:

| Kind | Pairs |
| --- | --- |
| `android-mount` | 86 (first control, 12 pairs: -0.72 % [-5.14, +2.85], CANNOT ANSWER; it is repeated with 86; repeated: +0.18 % [-1.22, +1.08], good) |
| `android-update` | 40, see below. Two controls said CANNOT ANSWER: 12 pairs +0.40 % [-1.98, +1.65], 18 pairs +0.37 % [-1.61, +2.07] |
| `android-scroll` | CANNOT ANSWER: the control of 12 pairs, `main` against itself, said +0.44 % [-1.66, +8.31] and asked for 134; more than 24 was not allowed. See the last section |

- **One last control for `android-update`** (2026-12-25, agreed before it starts; the new side has not run in this kind): 18 pairs were not narrower than 12, 3.68 points against 3.63. So the number is not raised step by step, because a control that is repeated until it passes can pass by chance.
  - It has 40 pairs. It is good when its 95 % range is at most 3 points wide and stays within -3 % and +3 %, as before.
  - Good: the comparison follows with 40 pairs on the same boot. The limit is the same.
  - Not good: there is no further control of this kind on this device. The row says CANNOT ANSWER, and instruction counts are proposed for it instead of time.
- **Change of the page, for `android-scroll` alone** (2026-12-25, after the trial of 2 pairs, before any scroll control and before any run of the new side):
  - What: `.page` in `page/App.tsrx` is `90vh` high. It was `100vh`. Nothing else of the page changed.
  - Why: a `List` in a page that can scroll does not scroll on Android. This is a fault of `main`, #1107, and not one of #1008. The page stands inside the 8 px margin of `body`, so with `100vh` it was taller than its root and could scroll by 8 px (21 px on this screen). With `90vh` it fits, and the list is the only thing that scrolls.
  - Seen, old side only: all four trial runs were invalid, "the list did not coast", 21 px where the finger went 720 px. Then two swipes by hand: the first one moved everything by 21 px, the second one moved nothing. Before that, this file expected the second swipe to move the list. That was wrong.
  - **Start condition:** a trial of 2 pairs on the old side with this page and the unchanged checks. If all its runs are valid, a control and a number of pairs of its own follow, with the same limit. If a run is invalid again, the row stops here and says CANNOT ANSWER. The page is not changed a second time.
  - `android-mount` and `android-update` use no swipe. `android-mount` is done and keeps its result, from the APKs of kit `2f1d2f6e0`. `android-update` runs its last control of 40 pairs and its comparison with the APKs of the kit that `rules-514.md` names, `4283bccf7`, as `android-scroll` does. This was written before that control.
- Only the `wrapped` pages run (`TEXT_KINDS=wrapped`), in the control and in the comparison. No other row decides here.
- Place: an API 34 emulator on the MacBook Air. One device and one boot for the control and the comparison, the display at 60 Hz, nothing else running on the machine.
- Before the control, a trial of 2 pairs of each kind in a folder of its own. It only shows that the kit works and that the pictures are right. Its numbers do not count.
- **Invalid, and no result:** a reboot or another device between control and comparison; another build or other work on the machine during a run; a different number of pairs or another APK than in the control; pictures of the first pair that differ in their lines, or rows without 2 to 4 lines.
- A dropped pair is named with its reason and is not a time. "CANNOT ANSWER" is not a pass.

## Changed on 2026-12-25 at 12:00: a calculated limit in place of the scroll row, before the rows it is taken from

The new side is `26ae9dbc068acb173c645da5674f0dbecef9d2d4` from here on. Nothing of it has run.

- **What is calculated:** the most that one new row can cost in a frame, as a part of the main thread's smallest time for a frame. It has to be at 3 % or below.
  - The cost of one row is the upper end of the 95 % range of (new side - `main`) in ms, divided by the number of texts. `text-wrapped-remount` gives it for wrapped rows (24 texts), `text-label-remount` for rows of one line (100 texts). Both pages have to pass.
  - The time of a frame is 1.32 ms. The smallest of 28 starts of `main` was 633.7 ms for 8 swipes, and 8 swipes have at most 480 frames (60 each). The frames were not counted.
  - So a row may cost at most **39.6 us** more.
- **One new row in a frame decides.** The finger moves 720 px in 96 ms, which is 125 px in a frame, and a row is 252 px high. This is calculated and not counted. The number for two rows, when Android prepares one ahead, stands beside the result and does not decide.
- **Why these pages:** `remountMs` has the first recording of each text's drawing in it. `firstCommitMs` of `android-mount` ends before the first drawing, so a cost that moves from measuring to drawing would look like a gain there. `android-mount` keeps its own limit of +3 %.
- **Not in any row:** the render thread, which puts the glyphs into the atlas.
- Over the limit, the coordinator hears the number before anything else is done.

## Changed on 2026-12-25: nothing runs beside a row

For every row that has not started, of `rules-1008.md` and `rules-514.md`.

- From before the lease opens until it is closed there is a file `timed-row` on the machine that measures. While it is there, nobody starts anything there: no fetch, no size measurement, no dry run, no look by hand.
- **Load and free space are read by `run.py` itself, between two pairs and never inside one.** It starts no program for that. The lines are in `<kind>-<mode>-host.txt`.
- A row starts at 32,500 MiB of free space or more. Below 31,000 MiB (`MIN_FREE_MIB=31000`) `run.py` stops before the next pair and prints no table. Such a row is no result. It counts as "not started" only if nobody has seen a number of it.
- The sizes of logs and databases are read once before the lease and once after it.

## Changed on 2026-12-25: three leases, and the space that each one needs

For the open rows of `rules-1008.md` and `rules-514.md`, before any of them has started. All on API 34, each row with its own control on its own boot.

| Lease | Content | Length, estimated | Starts at |
|---|---|---|---|
| A, first | `mount` with 86 pairs, `update` with 40: control and comparison each | 1 h 20 | 32,500 MiB |
| B | `text-label-remount` with 42 pairs: control, planted side, new against #1008, new against `main` | 2 h 05 | 34,000 MiB |
| C | `text-wrapped-remount`: control of 12, then the same four with 34 to 40 pairs | up to 2 h 10 | 34,000 MiB |

- The free space at the start is read before the lease opens. The stop stays at 31,000 MiB.
- **After A, and before B or C starts, its free-space record decides the form.** Expected lowest space = the space before the lease - what A lost in its first 12 minutes - A's loss for a minute after that x (length of the lease - 12). At 31,500 MiB or more the lease runs as in the table. Below it, it is split.
- **The split is the only other form:** lease 1 has the control, the planted side and new against #1008. Lease 2 has a control of its own and new against `main`. Both have the same number of pairs, and no comparison uses the control of another boot.
- The form of a row is never chosen after a number of that row has been seen.

## Changed on 2026-12-25 at 12:32: only the comparison that decides, before any number of the new side

No run of the new side `26ae9dbc068acb173c645da5674f0dbecef9d2d4` has started, and nobody has seen a number of it.

- **"New against #1008's head" is taken out of every timed row.** #1008 and #514 land together as one PR, so an app gets the new side against `main` and never #1008 alone. The comparison with `main` decides.
- **What stays in a row:** the control, which is `main` against itself; the planted side against the old side that it was made from, `affb819bd3bf85bfc0c6b9285734723e971688e5`, where the row has one; and the new side against `main`. The numbers of pairs and all limits stay.
- **#1008's head runs again only to look for a cause,** when the new side against `main` is over 3 % or cannot answer. It decides nothing.
- The leases, in place of the table above:

| Lease | Content | Length, estimated | Starts at |
|---|---|---|---|
| A, first | `mount` with 86 pairs, `update` with 40: control, then new against `main` | 1 h 20 | 32,500 MiB |
| B | `text-label-remount` with 42 pairs: control, planted side, new against `main` | 1 h 35 | 34,000 MiB |
| C | `text-wrapped-remount`: a control of 12, then control, planted side, new against `main` with 34 to 40 pairs | 1 h 25 to 1 h 40 | 34,000 MiB |

- **The split changes with it.** Lease 1: the control and the planted side. Lease 2: a control of its own, then the new side against `main`. When it is chosen stays as above.
- **`N` of `text-wrapped-remount`:** it is what the control of 12 asks for, at least 34 and at most 40; above 40 the row stops. The script writes `N` and the time into its results before the new side starts. It is copied into this file after the lease, because nothing runs beside a row.

## Changed on 2026-12-25, in the afternoon: rounds in place of pairs

The last section of [rules-514.md](rules-514.md) goes before everything in this file for `mount`, `update` and `scroll`: other numbers of runs, the new and the planted side against `main`, and
counts in place of the calculated limit when a time is missing. No run of the new side has started.
