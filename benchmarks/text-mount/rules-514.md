# #514 against #1008: time of a text's first mount and first drawing on Android

Written before the first run. Results are added as they come; the limits do not change. The last section says what changed after the first control, and it goes before the lines above it.

#514 breaks lines, and measures widths, at 64 times the size on the screen. A label is then shaped twice for its first drawing, once on the old side. A wrapped text is shaped twice on both. A label's first mount is where it can cost most.

- **Old side:** `affb819bd3bf85bfc0c6b9285734723e971688e5`, the head of #1008.
- **New side:** `2a1c3fa8eba5e66142b8a220f519538c70909f65` (`keep/1008-with-514`: #1008 and #514 land together). `native/android/bakenative/src/main` is that of `d7386dcfb5cc40879084db5d9028395db152f4fd`. A later commit counts as the same side only when `native/android/bakenative/src/main` has no difference.
  - What is built is `17cd40cdb34393c982d95182c4aadfd88114fea0`, the head that lands. It counts as the same side: `git diff --stat 2a1c3fa8e 17cd40cdb` names one file, the test `TextLinesInANarrowBoxTest.kt`.
- **One kit for all rows that are still open**, those of this file and `android-update` and `android-scroll` of `rules-1008.md`: kit `4283bccf7`, three APKs, `d297aa706` (`main`), `affb819bd` and `17cd40cdb`, with the same kit files. The checksums of the APKs and of the pages stand beside the results.
- **Program:** `benchmarks/text-mount`, the pages `text-label-remount` and `text-wrapped-remount`, kind `android-remount`. `diff` of the two `android-pages.sha256` prints nothing.
- **What a page does:** 60 times it replaces all its texts by new views with new words: 100 labels of two words on one line, or 24 texts of 2 to 4 lines. All of them are on the screen, so each is measured and drawn for the first time. No word comes twice, so no kept size helps.
- **Rows that decide, two:** `remountMs` of each page, the CPU time of the main thread for one remount. Work of the render thread is not in it.
- **Limit:** the whole 95 % range at +3 % or below, in each of the two rows.
- **The sum against `main`, the same limit:** `d297aa706dde10bbc7c98c0f55efe1f6cb1304fe`, on which #1008 stands, against the new side. It runs after the row against #1008, on the same boot, with the same pages, number of pairs and control. A row passes when both ranges are at +3 % or below. If only this one is above, the coordinator hears it before anything else is done.
- **Trial:** 2 pairs, old side against old side, in a folder of its own. It shows that the kit works and that the pictures are right. Its times are used once, for the planted slowdown, and to see how long a pair takes. None of its numbers counts, so it may run on an earlier boot.
- **Planted slowdown:** the old side with a fixed time of work for each text that is measured, 10 % of the trial's time for one text of that page (8 % before 2026-12-25, changed before any run). Both slowdowns are in one commit, each for its own page. The work runs once for each new text, also when a text is measured more than once in a remount, and it uses the CPU of the main thread: it is no sleep. The time and the SHA go here before the control starts.
- **First, the control:** old side against old side, 12 pairs. It is good when its 95 % range is at most 3 points wide and stays within -3 % and +3 %.
- **Number of pairs:** the last line of the control gives it. If it is above 12, the control is repeated **once**, with that number, in a new results folder. If it is not good then, the row says CANNOT ANSWER, and counts of instructions are proposed for it, as in #985.
- The number goes here and into the PR text **before the new side runs**, and does not change after that:

| Row | Pairs | Planted work for each text | SHA of the planted side |
| --- | --- | --- | --- |
| `text-label-remount` | 42 | 32,480 ns (trial: `remountMs` 32.480 x 0.10 / 100 labels) | `deb9d64b368da029b1511b782d1c02ca51edf09d` |
| `text-wrapped-remount` | not known yet | 110,896 ns (trial: `remountMs` 26.615 x 0.10 / 24 texts) | `deb9d64b368da029b1511b782d1c02ca51edf09d` |

`remountMs` of the trial is the mean of its four runs, two pairs of one APK: 32.877, 32.850, 31.520, 32.675 and 22.417, 27.649, 28.158, 28.236 ms.

- **Second, the planted slowdown:** with the same number of pairs, before the new side runs. It must say "ABOVE 3 %". Otherwise the row says CANNOT ANSWER.
- **A row goes on by itself:** a bad control of one row does not stop the other.
- **Pictures of the first pair:** 100 labels on one line each, or 24 texts of 2 to 4 lines, all of them visible, and no text cut. Lines of the old side may break inside a word: that is the fault #514 repairs. Name those texts.
- **For the report, no limit:** the number of shaped words for each label on `main`, the old side and the new side.
- **Order:** trial, control, planted slowdown, the row against #1008, the row against `main`. The rows of `rules-1008.md` follow in a lease of their own, with their own controls.
- **Place:** an API 34 emulator on the MacBook Air. One device and one boot for control, planted slowdown, comparison and the sum against `main`, the display at 60 Hz, nothing else running on the machine.
- **The lease lives 3 hours.** If it would end inside the comparison with `main`, that part does not start: a new boot needs its own control and planted slowdown.
- **Invalid, and no result:** a reboot or another device in between; another build or other work on the machine during a run; a different number of pairs or another APK than in the control. A dropped pair is named with its reason and is not a time. "CANNOT ANSWER" is not a pass.

## Changed on 2026-12-25, after the first control and before any run of the planted or the new side

- **The first control (12 pairs, 09:58 to 10:15) is invalid and no result.** The device farm started an iOS simulator on the same machine from 10:00:19 to 10:00:53; the load was 28 in pair 1, and one label run took 56.5 ms. Its numbers, for the record: `label` -0.47 % [-2.63, +1.57], asked for 24 pairs; `wrapped` -0.82 % [-4.03, +0.94], asked for 34.
- **`text-label-remount` is decided by time.** One new control of 12 pairs takes the place of the invalid one. The row takes its own number of pairs, which is the number its own range asks for, no longer the widest of both pages. It is at most 26, what fits in one lease. Above 26 it goes to counts of instructions too.
- **`text-wrapped-remount` is decided by counts of instructions**, whatever a new control would say about its time. It gets no verdict from times.
  - What is counted: the instructions of the app's main thread for one remount, over the same 60 remounts.
  - First, the emulator has to show that it counts real instructions of the processor: the old side against itself within 1.5 points, and a planted cost of known size found within 10 % of that size. If it does not, the row stops and is reported. No clock takes the place of the counter.
  - Then the planted slowdown is seen, before the new side runs. The limit stays: the whole 95 % range at +3 % or below, against `affb819bd` and against `main`.
- **The time row opens the label page only** (`REMOUNT_PAGES=text-label-remount` in `run.py`). Each page has always run in a new process of its own.
- **A lease of anyone else on the same machine during a run makes it invalid, and it is taken again.** The farm's list of leases is read before the numbers of a row are looked at.
- The text of the pull request says which row is time and which is instructions.

## Changed on 2026-12-25 at 11:20, before the second control of `wrapped`

- **The emulator has no counter for instructions.** Its kernel lists no counter of the processor, and `instructions:u` "is not supported on the device" in three of three tries. So the lines above about counts for `text-wrapped-remount` do not hold any more, and no clock was put in their place.
- **`text-wrapped-remount` is decided by time, in one run.** One new control of 12 pairs takes the place of the invalid one; it opens the wrapped page only (`REMOUNT_PAGES=text-wrapped-remount`).
  - The number of pairs is the one this control asks for, but at least 34 and at most 40. Above 40 the row stops after the control.
  - The control is then repeated once with that number, and the planted slowdown must be seen with it, as in the rules above.
  - The limit stays: the whole 95 % range at +3 % or below, against `main` and against `affb819bd`.
  - No pair may be dropped, and no one else may have a lease on the machine. There is no second run.

## Changed on 2026-12-25 at 11:30, after the second control of `label` and before any run of the planted or the new side

- **The second control of `label` is valid, and it asks for 42 pairs:** old side against itself, 12 of 12 pairs, -0.77 % [-3.10, +2.46], no other lease. The most was 26. That number was what fits in one lease of 3 hours when both pages run; the label page alone needs half the time.
- **`text-label-remount` is decided by time with 42 pairs**, for the control, the planted slowdown and both comparisons, against `affb819bd` and against `main`. The two sides change places from pair to pair in each of them. The new boot starts with the control of 42.
  - It is one run, on one boot and in one lease. No pair may be dropped, and no one else may have a lease on the machine.
  - The limit stays: the whole 95 % range at +3 % or below in both comparisons.
  - A control that is not good, or a planted slowdown that is not seen, ends the row as CANNOT ANSWER. There is no third try.
- **If a row ends as CANNOT ANSWER,** the report has its ranges and what was counted on both sides: how many texts are measured, how often, and the allocations.
- **Order:** `wrapped`, then `label`, each in a lease of its own.

## Changed on 2026-12-25 at 11:35: the planted slowdown, before it ever ran

- **The first planted side, `cbc3066ca2b9c5b0e5caf60ff2fc5b94f76627ce`, was wrong and did not run.** The core also measures each word of a text alone. Such a word has no space, and the planted work gave it the time of a whole wrapped text. By calculation the slowdown was about 78 % on the label page and 80 % on the wrapped page, not 10 %.
- **The repaired side is `deb9d64b368da029b1511b782d1c02ca51edf09d`:** a text without a space costs nothing. The times for each text stay: 100 x 32,480 ns and 24 x 110,896 ns for one remount.
- **The planted run is checked for its size too.** Its middle value has to be between +7 % and +13 %, and its whole 95 % range above +3 %. Otherwise the planted slowdown does not count, and the row stops as CANNOT ANSWER.

## Changed on 2026-12-25, before any run of the new side: another commit is the new side

- **The new side is `26ae9dbc068acb173c645da5674f0dbecef9d2d4`** in every row that is still open, of this file and of `rules-1008.md`. It takes the place of `17cd40cdb34393c982d95182c4aadfd88114fea0`, on which it stands, with two commits more: a text of one line is drawn with the letters that were measured, so its first drawing shapes no letters again.
- **`mount` and `update` run again with it.** Their results of `17cd40cdb` and of the commits before it do not count for this side.
- **The old side `affb819bd3bf85bfc0c6b9285734723e971688e5` and `main` at `d297aa706dde10bbc7c98c0f55efe1f6cb1304fe` stay.** So a valid control stays valid within its boot, and the planted side stays `deb9d64b368da029b1511b782d1c02ca51edf09d`: it is the old side with a fixed time of work, and it is compared with the old side.
- **What the label page can show:** a host keeps 128 measured lines. The page has 100 labels, up to 300 entries with their words, so it is over that limit. It shows the saving on the words, not the one on the line.
- The limits, the numbers of pairs and all other rules stay.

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
