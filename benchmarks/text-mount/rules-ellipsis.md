# "…" PR 1 against main: time of text in pieces

Written before the first run. Results are added as they come; the limits do not change.

PR 1 lets the host draw the lines of the core for every text that has texts inside. That is more paint data for the first mount, and one
more host call when a text of another width comes. An update that keeps all widths makes no more calls than before. The result also decides
whether #1000 becomes a part of PR 1.

- **Old side:** `e9e8f7ee587e59602d0bf48b8a908efce6f06a12`: `main` at `11450cc79`, with #1008, #1012 and #1086 (`9f30f0aad`) and the repair of #1093 (`311507fd3`).
- **New side:** `9b9a88dde8dc0d9af58c536828a7427043e4762f`: the old side with PR 1, and nothing else.
- **Planted slowdown:** `5ca846f67e43791f3c4502ff889484568fcf18aa`: the old side with 50 microseconds of work for each text with texts inside that the core places. Not for `main`.
- **Program:** `benchmarks/text-mount` with `TEXT_KINDS="wrapped pieces styles clamped"`. The same page and the same counters on both sides; `diff` of the `android-pages.sha256` (on iOS `ios-pages.sha256`) of any two sides prints nothing.
- **All four kinds have the same texts**, 2 to 4 lines each. They differ only in this:

| Kind | Each row | What changes for it |
| --- | --- | --- |
| `wrapped` | one text | nothing: the control inside the comparison |
| `pieces` | a text with two texts of one style | drawn from the core's pieces, no longer by Android's own layout |
| `styles` | the second one has another color | the same |
| `clamped` | `styles` with a clamp of 4 lines, which cuts nothing | the same |

- **Rows that decide on Android, twelve:** `firstCommitMs` of the four `-mount` pages (1,000 rows), `updateMs` of the four `-update` pages (100 rows, every update has new words, so the pieces move) and `updateMs` of the four `-keep` pages (100 rows, only the digits of the name change, so no piece moves).
- **Rows that decide on iOS, four:** `firstCommitMs` of the four `-mount` pages. The kit has no update row for iOS.
- **Limit:** the whole 95 % range at +3 % or below, in each of these rows. If only the kinds without a clamp are above it, PR 1 keeps the clamp rule and the rest gets its own PR.
- **First, the control:** old side against old side, 12 pairs, for `android-mount`, `android-update`, `android-keep` and `ios-mount`. It is good when its 95 % range is at most 3 points wide and stays within -3 % and +3 %. Otherwise the row says CANNOT ANSWER.
- **Number of pairs:** the last line of each control gives it. If it is above 12, the control is repeated with that number in a new results folder. The numbers go here and into the PR text **before the new side runs**, and do not change after that:

| Kind | Pairs |
| --- | --- |
| `android-mount` | not known yet |
| `android-update` | not known yet |
| `android-keep` | not known yet |
| `ios-mount` | 20 in the last job; 12 in the two controls before it, see below |

- **Second, the planted slowdown:** old side against `5ca846f67`, with the same number of pairs, before the new side runs. The three kinds in pieces must say "ABOVE 3 %" in each kind of run, and `wrapped` must be ok, because its texts have no texts inside. Otherwise the run cannot see what it is asked for, and says CANNOT ANSWER.

- **`ios-mount`, before the new side ran** (2026-12-25, kit `010e16cb6`):

| Kind | Control, 12 pairs | Planted slowdown, 12 pairs |
| --- | --- | --- |
| `wrapped` | +0.09 % [-1.19, +1.15] | ok, as it must be |
| `pieces` | -0.08 % [-0.74, +0.56] | +7.42 %, ABOVE 3 % |
| `styles` | +0.06 % [-0.51, +0.85] | +7.67 %, ABOVE 3 % |
| `clamped` | +0.42 % [-0.31, +0.91] | +6.70 %, ABOVE 3 % |

- **`ios-mount` runs once more, on one boot** (written 2026-12-25 06:36, before that run and before the new side ran at all): the script had shut the simulator down after the control and the planted slowdown above, and a reboot between control and comparison makes a result invalid. So control, planted slowdown and new side run in one job on one boot, 12 pairs each. The reason is this rule, not a result. The numbers above, from the boot before the shutdown, do not count and stay in the report. If the new control is not good, or the planted slowdown is not seen as asked, the job stops: CANNOT ANSWER. There is no third control.

- **Result of that run, 2026-12-25: CANNOT ANSWER.** The control was too wide in one row: `wrapped` -0.10 % [-2.35, +1.35], 3.70 points wide, the limit is 3. The other three rows were good. The job stopped there, and the new side has not run.

- **One last job for `ios-mount`** (written 2026-12-25 06:53, before it and before the new side ran at all; the audit agreed): control, planted slowdown and new side with 20 pairs each, the number the last control asked for, in one job on one boot. Directly before the pairs of each part, both sides start twice, in turns. These four starts are printed and do not count. The reason: the first two pairs after the boot were the farthest apart (-7.91 % and -4.48 %). That the boot is the cause is a guess. If the planted slowdown is not as asked, the job stops. If the control of a row is not good, that row is out. If it is `wrapped`, its time stays "cannot answer" for good, and the row is judged by counts of instructions, as in #985, with the whole range at +3 % or below. No other time series follows. Both earlier controls stay in the report.
  - **Rows go on by themselves** (written 06:54, before the control started; the coordinator decided it): a row with a bad control says "cannot answer", and the others go on to the planted slowdown and the new side, each only with its own good control and all other conditions. If none of `pieces`, `styles` and `clamped` has a good control, the job stops.
  - **The log of the app goes to the internal disk** (written 07:29, before the control; the coordinator agreed): the job stopped three times before its first pair. At 07:11 a script had a wrong path. At 07:26 and in the check at 07:28 the app did not start, because macOS refused the file for its output: `System Policy: xpcproxy_sim(6159) deny(1) file-write-create` on the external disk (this line is from 07:28; at 07:26 the simulator gave the same error). The last start that worked this way was before 06:43. Why it changed is not known. No start had finished and no number had been seen. Now the output goes to a folder on the internal disk, for the old side, the planted slowdown and the new side alike. Builds, pairs and limits stay.

- **Android: other commits** (written 2026-12-25, before any run of these pages on Android; the coordinator and the audit agreed). The decision on the joined word has been made: its repair is in the new side.
  - **Old side:** `5323631dd6721832a31e7de4489785a3f9b79b7f`.
  - **New side:** `1f3c11c5e1a42108795b5576fcdb728c22ad0308`. It has the repair for joined words. The texts of these pages are Latin, so they keep their pieces.
  - **Planted slowdown:** `1e040b5778afb0bc5f94ad6ae802d1d44c4f58ac`: the old side with work for each text with texts inside that the core places, 8.5 microseconds when it is mounted and 34 when it is placed again. The 50 microseconds of iOS would be far too much for a mount here.
  - **Its size is calculated, not measured:** +7 to +13 % as long as the old side needs 65 to 121 ms for a mount and 26 to 48 ms for an update. The trial of the old side has to show that first. Outside of it the two numbers change before anything else is built, and the new numbers go here.
  - `wrapped` has no planted work and must be ok.
- **Android: rounds in place of pairs** (written 2026-12-25, before any run of these pages on Android). This goes before what is said above about pairs and controls for `android-mount`, `android-update` and `android-keep`. The method is the one of `rules-514.md` on `keep/514-text-bench`; the numbers of pairs that a control of 12 asked for were too small there.
  - A round is old, old, new, in changing order; every second round has the planted side too. The control is the second old run against the first. The new and the planted side are compared with the mean of the two old runs of their round.
  - The trial of the old side gives how far two runs are apart. From that the rounds and leases of each row are calculated, for a chance of 90 % or more of an "ok" without a difference. They go here before the first lease and do not change. **They are not known yet, and nothing runs before they are here.**
  - Nobody looks at a number before the last lease. A lease that breaks off keeps its whole finished rounds and is not taken again. A row that is short by more than 10 % of its rounds is void.
  - "ok" needs a control at most 3 points wide and within -3 % and +3 %, the middle of the planted side between +7 % and +13 % in each lease with its whole range above +3 % for the three kinds in pieces, and the whole range of the new side at +3 % or below.
  - Before the first run the script lists our own programs on the machine and stops when one is not on its written list. Since 2026-12-27 their processor time decides instead, see `rules-514.md`.
  - Each page has a plan of its own for `rounds.mjs`, with its own rounds and results folder. Several rows may follow each other in one lease, on one boot. The plans of the `wrapped` pages say `"plantedCosts": false`: their planted side has to stay at +3 % or below.
  - The four `-mount` and `-update` pages and the `-keep` pages are twelve rows. The trial is `trial-pieces.mjs`: 12 starts of each page, on the old side alone, about 35 minutes. It says for each page how far two runs are apart, and the fewest rounds that are enough in one or two leases.
- **Android: the commits of the rows that run** (written 2026-12-26, before any run of these pages on Android). They replace the three above, because `main` has the text changes of #1008, #1012 and #1086 now.
  - **Old side:** `782ef24ca48db11e7defee1e0a199793c24bc1a1`, `main`.
  - **New side:** `3489b19b76f05ea34cf3379bb2acbfb5a95b6158`, the same `main` with PR 1. It takes the place of `97dbb6719ef704180122d5042afa47ac4f6ff5b4`, which never ran: two repairs of the core and the Android host came after it. If a repair changes a file of the Android host or of the core, the new commit goes here before its first run.
  - **Planted slowdown:** `e62b557a7c2f397d3b24718fd4187cd18c7d982c`: the old side with real work. Android shapes 15 of 100 paragraphs once more when they are mounted, and 60 of 100 when they change, with other words of the same length. The loop of the planted side before it only used up time. In the rows of #514 such a loop spent its CPU time and the row did not show it, so it is gone.
  - **Its size is measured, not calculated.** After the trial of the old side, `trial-pieces.mjs run <planted> <results> planted` starts the three pages of `pieces` 12 times, and `size` compares. Each has to be 7 to 13 % slower. If not, only the two shares change, once, and the new commit goes here; if the size is still wrong then, the audit decides.
  - The two trials are two leases, because the free space of the machine does not hold both. The sizes come from two boots, so they are an estimate; in a row the planted side is judged against the old side of its own round.
  - What of ours runs beside a trial or a lease is written down, as in `rules-514.md`.
- **Pictures of the first pair:** 2 to 4 lines in each row, no "…", the second part in green for `styles` and `clamped`. Lines of the old side may break at other places in the kinds in pieces: that is the fault PR 1 repairs. Name those rows.
- Place: Android on an API 34 emulator on the MacBook Air, iOS on a simulator on the Mac mini. One boot, invalid runs and dropped pairs: as in [rules-1008.md](rules-1008.md).
- `firstCommitMs` ends before the first frame is drawn. The time to draw is not in these numbers.
