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

## Changed on 2026-12-25, in the afternoon: rounds in place of pairs, before any number of the new side

This section goes before everything above it and before the parts of [rules-1008.md](rules-1008.md) about `mount`, `update` and `scroll`. The audit agreed to
its conditions. No run of the new side has started.

- **Why:** the numbers of pairs were too small. A control without a real difference would have passed in 70 to 74 % of the cases for `mount`, 88 % for `update`,
  46 to 69 % for `label` and 44 to 57 % for `wrapped`. The control "asked for" the number at which half of the controls fail by chance. The control of 12 for
  `wrapped`, with 34 to 40 pairs after it, is gone.
- **Sides:** `main` `d297aa706dde10bbc7c98c0f55efe1f6cb1304fe`, new `2fba55954720a6536bbd873a9d063161477b60d9`, planted `4deee2e52b1f9981decacd922bfdfa7c8b98369c`:
  `main` with about 10 % more time on each page. The planted side of #1008's head is no longer used.
  - `2fba55954` is `26ae9dbc0` and two commits more: a line is looked up once when it is drawn, not twice, and the settings of a text layout are no object. The head that lands
    has the same two: `fbd128757a28b0af15e75be0b8150d694e1e3cdb`. It also has two merges of `main`, so other Android files differ. One of them shows in the counts: mounting a text
    makes 16 B less, because `main` no longer looks up a shader for each color.
- **A round** is `main`, `main`, new, in changing order. Every second round has the planted side too. The control is the second `main` against the first.
  The new and the planted side are compared with the mean of both `main` runs of their round. `rounds.mjs` does it.
- **Fixed before the first lease, for the whole row:** the rounds and the leases. There is no other lease after a look, and no lease runs twice.

| Row | Rounds | Leases | Rounds in one | Runs in one | Minutes, with 5 for the start | Space one lease uses | Chance of "ok" without a difference |
|---|---|---|---|---|---|---|---|
| `text-wrapped-mount firstCommitMs` | 120 | 1 | 120 | 420 | 27 | 2.2 GB | 96 % |
| `text-wrapped-update updateMs` | 48 | 2 | 24 | 84 | 30 to 35 | 2.4 to 2.8 GB | 98 % |
| `text-label-remount remountMs` | the trial decides | 2 at most | | | 37 at most | 3.0 GB at most | 90 % or more, else no time |
| `text-wrapped-remount remountMs` | the same, and only if the machine has nothing else to do | 2 | | | 37 at most | 3.0 GB at most | 90 % or more, else no time |

- The space is calculated with 80 MB a minute. A lease starts at 34,000 MiB or more and stops below 31,000 MiB.
- **Nobody looks at a number before the last lease.** `rounds.mjs lease` prints only how many rounds are done. `rounds.mjs judge` refuses while a lease is missing.
  Its answer has the result of each lease beside the whole. A lease alone decides nothing, but for its planted side.
- **A lease that breaks off:** its whole finished rounds count, and it is not taken again. A round with one run missing does not count at all. If the row is short
  by more than 10 % of its rounds, it is void.
- **"ok" needs all of these:**
  - The control's 95 % range over all rounds is at most 3 points wide and within -3 % and +3 %.
  - The middle of the planted side is between +7 % and +13 % in each lease, and its whole range over all rounds is above +3 %.
  - The whole range of the new side is at +3 % or below.
- **Nothing of ours runs beside a row.** Before the first run, `rounds.mjs` and `trial.mjs` list our own processes on the machine and stop when one is not on `host-processes.txt`.
  - **The filled list stays on the machine that measures.** It names private programs, so it goes into no branch, pull request, issue or message. The file in this folder stays empty.
  - The SHA-256 of the filled list stands beside the result of the trial and of each lease. After a change of the list, both hashes and the reason stand there.
- **Before each lease, the lane that times asks every lane on the machine to end its watches and timers.** Its start line names the lanes that answered.
  A lane's own watch can wake it during a lease: a monitor, a timer, a watched pull request or a message.
- **What starts during a lease is written down too.** `beside.mjs` looks between two rounds, or two pairs of `run.py`, and never inside one. It sees our processes that are new,
  and the time of the last change of each lane's session file. A process that starts and ends inside a pair is only seen through that file.
  - `LANES` names a list with a line for each lane: a short name and the path of its session file. Each lane names its own, and the lane that
    times is on the list too, because its own agent can wake beside its row. No folder is searched and no file is opened.
    The list stays on the machine that measures.
  - **If something ran, the first line of the result says so,** with the time and the lane's short name or the program's name.
  - **There are three kinds** (the audit, 2026-12-25, for every timed row):

    | What ran | What it does |
    | --- | --- |
    | Ours, without load: a turn of a lane, a report, a look by hand | marks its pair or round, which stays. A look by hand stays forbidden |
    | Ours, with load: a build, a test, an install, a bundle, one more device | the row is void |
    | Not ours, or not known | marks its pair or round, which stays. Nobody looks for the cause |

  - **A program's name comes from its whole path,** also when the path has a space, as `launchd_sim` below `iOS 18.1.simruntime` or Java below `Android Studio.app`.
    The path goes up to the first space where a file ends. The check of the `mount` lease of 2026-12-25 cut it at the first space and had one rule more:
    a first line with `iOS` or `Android` as a program goes to the audit before anybody judges. That line named neither.
  - **What is marked:** the pair before the look. A program still ran when it was seen, so it marks the next pair too. One that stays marks no later pair:
    it is there for both sides of them, and the control shows whether it disturbs. It stays in the first line, with the time of its start.
  - **The script makes the verdict twice before anybody sees a number,** with all pairs and without the marked ones. If both are the same, it holds, and the numbers
    of all pairs are reported. If they differ, or if more than 15 % of the pairs are marked, the row cannot answer and goes to the audit. When a control gives a limit, the narrower one of the two holds.
    `judgedTwice` in `beside.mjs` does it for `rounds.mjs` and `trial.mjs`, and `twice.py` for a kit in Python.
  - `run.py` does not judge twice: each alarm closes its numbers until the audit has decided, and then `--decided` prints them.
  - **What the look cannot know:** a build that starts and ends inside one pair, and what a lane did in its turn. The lane says it afterwards. If it was load, the row is void.
    A program does not say whose it is, so a build of the owner closes the row too. The audit decides then, before anybody sees a number: if no lane of ours ran it,
    its pairs are marked and the row is judged twice like any other.
  - **A row that breaks off is looked at once more,** since the disturbed round has no line of its own. If that look fails, the line says "not known", and the row goes to the audit.
- **When the free space falls beside a round** (the audit, 2026-12-25 at 18:19, after lease 1 of `update` and before anybody had seen a number of it):
  - **Lease 1 of `update` holds.** Its first 8 readings were between 36,774 and 36,364 MiB. Before round 9 there were 31,326 MiB, and after that between 39,415 and 43,952.
    The cause is not known. No program of ours was seen that could have done it. The check does not name programs of macOS.
  - **One verdict more,** beside the two of the alarm rule: without rounds 8 and 9. All three are the same, or the row cannot answer and goes to the audit.
    The jumps after round 9 are only named: `rounds.mjs judge update.json <results> --space=1:8,9`.
  - **In lease 2 the same reading stands before each round.** When it falls by more than 3,000 MiB from one round to the next, both go into the same third verdict (`spaceRounds`).
    The stop at 31,000 MiB stays.
- **Lease 2 of `update` needs another boot id than lease 1.** The farm starts each emulator from a saved state, so the id was the same in each lease of that day. The device is started
  again inside the lease (`adb reboot`), then it rests for 2 minutes before the first run. The lease does not start when the id is the one of lease 1. No setting of the farm changes.
  A trial of it on 2026-12-25 at 18:21 gave a new id after 21 s, and its load was below 1 again after the 2 minutes. The row of `mount` has one lease and names its one boot.
- **A lease that stopped before its first run is not started,** so it may start again. This holds only when its file has no line of a round, says `"finished":0`, and the
  reason is the process check or the free space at the start. The file is kept as `lease-<n>.not-started-<k>.jsonl`. If the same lease is stopped three times, it does not
  try again before the cause is known.
- If `mount` or `update` gives no answer, it goes back to the audit.
- All rounds of a lease are on one boot. `rounds.mjs` reads the boot's id after each round and stops when it is another one.

### `update`: a third lease with the planted side only, if the counts ask for it

Written on 2026-12-25 after both leases of `update` were judged ("CANNOT ANSWER, planted side in lease 1"), and before any count. The two leases stay as they are.

- **First the counts, without a time.** P is the CPU time that the planted runs of one update really take inside the time stamps, on the clock of their own thread.
  The addition of a lease is the median over its planted rounds of planted minus the mean of both `main` runs: 0.7062 ms in lease 1 and 0.5264 ms in lease 2.
- **The row is accepted without another lease** when all work of the new side lies inside the measured thread and the time stamps, and the addition of each lease is between 0.5 P and 1.5 P.
- **Otherwise one more lease, once:** `main`, `main` and a new planted side that does real work.
  It is `b2be1c9e4e4c5a69f2977086ae65f20ea80f3f55`, which measures 36 of the 100 texts of each update a second time. When the count is far from 3.4 ms, that number changes, and the commit with it. It is counted first, and its P goes into the plan as `addedMs`. No new side runs.
  The plan has `"only": "planted"`, one lease and a results folder of its own. The pages, the limits of the free space and the marks are those of the other leases.
- **It passes** when the control is within 3 % and at most 3 points wide, the median addition is between 0.5 P and 1.5 P, and the whole 95 % range of the addition is above 0.
  All rounds, the ones without the marked rounds, and the ones without a fall of the free space have to say the same. Then the two leases hold as they are.
- **It does not pass:** the row cannot answer, for good, and the audit decides by counts.
- **Another boot than both leases:** their ids are `otherBoots` in the plan, and the lease does not start on one of them.
- **Rounds: 36.** The audit fixed it on 2026-12-25 before any count. From the 48 control pairs of the two leases, a good control has a chance of 84 % with 24 rounds and 96 % with 36;
  without one round of 12 it is 80 % and 93 %.

**The counts,** 2026-12-25 at 19:28 on API 34, one run of each side, never timed. Raw lines: `d440e5a24672aee2073d602d318c664030b13fb6` (`keep/1008-counts-raw`).

- **New side** (`9a1432e02`): every counted place ran on the main thread and inside the time stamps, 100 times in each of the 60 updates. None lies outside or crosses a stamp.
- **Planted side of the two leases** (`7e1c2037f`): 6,000 runs, all on the main thread and inside. **P = 3.4608 ms,** so an addition belongs between 1.7304 and 5.1912 ms.
  The leases had 0.7062 ms (0.20 P) and 0.5264 ms (0.15 P). **The row is not accepted,** and the third lease runs.
- **New planted side** (`d9c3b39eb`, the counters on `b2be1c9e4`): 2,160 runs, 36 in each update, all on the main thread and inside. **P = 2.6245 ms,** so its median belongs
  between 1.3123 and 3.9368 ms. It is `addedMs` in `update-planted.json`, the plan of the lease.

### The trial of the remount pages

- `trial.mjs`, on `main` alone, built with `REMOUNT_BLOCKS=3`: 12 starts of each page. A page does 180 remounts in three blocks of 60 with a rest between them, and
  the CPU time is read after each. No word comes twice in the 180. It takes about 15 minutes. It writes the free space before and after.
- It says for 60, 120 and 180 remounts how far two runs are apart, how many rounds two leases hold, and the chance of an "ok" without a difference.
- **A page gets a time only if that chance is 90 % or more in two leases.** The number of remounts with the best chance is taken. It goes into the plan and here, before
  the first lease of that page. The kit is then built with that `REMOUNT_BLOCKS` for all sides. None of the trial's times counts for a row.
- **Otherwise the page gets counts, and the text says "no time could be measured".**

### Counts for `label` and `wrapped`

- For one new text and for all texts of one remount, on `main` and on the new side: layouts, shaped lines, widths, calls of paint and canvas, and bytes on the Java heap,
  until the text is measured, mounted, drawn, and drawn again. `TextFirstDrawCountTest` and `TextFirstDrawAllocationTest`, API 28 and 34. The files are the same on both sides:
  `6c3ed9ff8d5d797e0b73d4226077088c1a9f1d83` (`main`), `9131773b4ae301e059a9e1bf2fb391208c43c083` (new, the timed side) and
  `947e0cfab08c1d0be5e6958d5832168be515a191` (new, the head that lands).
  - They ran once before (2026-12-25, 14:30), at `dc5e40d81`, `9829f1870` and `d4906582e`. Every count was as expected. Measuring a wrapped text made 16 B more than on `main`: the
    object that held the settings of its layout. It is gone. The test of a list's row was red at its own check on all three sides, because it weighed the planted object on other texts.
    Now it uses the same ones, and still asks for 16 B.
- The Rust core is the same on both sides, so it asks the host for the same measures: `git diff d297aa706 2fba55954 -- native/rust packages` names one file, a test.
- **None of these may be higher:** layouts, widths and shaped lines, texts drawn, bytes on the Java heap, kept lines. A higher one goes to the audit with its cause, before any lease.
- **Two may be higher, with two bounds:** changes of the paint (its size is set for the large letters and put back) and calls of the canvas (save, move, scale, restore).
  - Their number is fixed for each text and each drawing. It does not grow with the length of the text or with the number of kept lines. `TextDrawCallsTest` asserts it and lands with the change.
  - A drawing that changes nothing makes none of them: a view that is only moved or scrolled is not drawn again. `OneLineLabelDeviceTest` asserts it on a device: `880deb9d9412406e4d539b3d1298cdb5364d3916`.

### Scrolling

- The limit of 39.6 us for a new row is calculated from the times of `label` and `wrapped`. Without both times there is no such number. Then the counts for a row that comes into
  view decide (`aNewRowOfTheList`), and the text of the pull request says so.

### Order

1. The counts, and `OneLineLabelDeviceTest`. A red one ends it here: a time would say nothing.
2. `mount` (one lease), then `update` (two leases).
3. The trial, then `label` if the trial allows it. `wrapped` comes last.

Changed on 2026-12-25: the trial stood before `mount`. This was written at 17:08, half a minute after the lease of `mount` had started at 17:07:56, without a look at a number.
Neither the trial nor `update` had run. The trial needs about 2,000 MiB, after which `mount` could be short of the space it starts with.
Nothing in `mount` or `update` depends on the trial: it decides only about the two remount pages.

**Starts before the leases, with the builds of the leases:** on API 34, from 17:01 to 17:03 on 2026-12-25.

| Side | `text-wrapped-mount` | `text-wrapped-update` |
|---|---|---|
| `main` `d297aa706` | 6: one for the picture, five to see how long a run takes | 1, for the picture |
| new `2fba55954` | 1, for the picture | 1, for the picture |
| planted `4deee2e52` | 1, for the picture | 1, for the picture |

- The output of the kit went to `/dev/null`, so nobody saw a measured time. Only the seconds of whole runs and the pictures were kept.
- Earlier builds of `main` at the same commit ran from 05:28 to 11:47 in the trials, the controls and the earlier comparisons, also on these two pages. Their times were seen,
  and the numbers of rounds come from their spread. None of those runs is in the result of a lease.
