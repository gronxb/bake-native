# #1049 against main: rows, pairs and limits. Written before the first run.

- Programs: `b-main` (54357a0fb, the base of #1049) and `b-new` (the commit with repairs A and B; c27c047fc0d76c1347c718896aed614b9d548584, written here before the run). `705bce2fd` is not measured: its setup round was far above the limits. The same bench source, profile unit-perf at opt-level 3, no debug checks, no link-time optimisation in both.
- A round runs main, control (main again) and new. The order turns. 30 rounds. No round is dropped.
- Each on logical processor 4 at high priority, a hidden window, scale of this PC.
- A row is the median time from the event until the window has drawn: press (one letter at the end), click (places over the field), scroll (40 px a frame, on a page of its own), repaint (a frame in which nothing changes, as when a caret blinks; the host has no blink of its own to time).
- Fields: 20 and 200 Latin letters, 20 Korean letters, a text area with 50 lines; one line with a URL of 2,000 letters, 10,000 Latin letters, 10,000 Korean letters.
- Every field is measured twice: "default" (no named font) and "named" (its `font-family` names an installed font, Georgia for Latin and Malgun Gothic for Korean). main draws both with its default font.
- Limits set again by Audit before the first run; they replace the earlier ones.
  - Default field, every row, short and long: PASS when the upper end of the 95 % range against main is at most +3 %. No allowance in ms.
  - Named font, short rows without a change of the text (repaint, click, scroll): at most +3 %, upper end.
  - Named font, the four short rows, press (one typed letter): the upper end of the 95 % range of (new - main) is at most 0.5 ms. Audit, given through the coordinator, written here 2026-12-24 16:32 UTC. It replaces "+3 % or 0.1 ms" for these rows only.
    - This limit was set after unjudged local numbers of 0.26 to 0.45 ms had been seen (0.15 to 0.39 ms in the setup round before them).
    - It is the last change of this limit. Above 0.5 ms the row is over. A control outside its limits is CANNOT ANSWER here too.
  - Named font, long rows: the median of the new program is at most 1 ms. Where the median of main is above 1 ms in the judged run, the upper end is at most +3 % instead. Under 1 ms but more than twice main's time is no red; the text names it with the reason.
  - Anything above goes to Audit with the range in ms.
- Control: good when the 95 % range is at most 3 points wide and within -3 % and +3 %, in each row judged in %. Otherwise CANNOT ANSWER for that row.
- Before the run: `quiet.ps1` of this folder says QUIET. T3 Code is a named exception; its share of one core stands beside each run.
- Changed for this one run (Audit, 24 Dec 16:09 UTC):
  - The Windows service PcaSvc is written beside the numbers and is no reason to stop.
  - The idle limit of the quiet check is 60 % instead of 75 %. Every other rule stays, the control above all.
  - One run. No repeat, and no lower limit afterwards.
  - The CPU cycles of the measuring thread (`QueryThreadCycleTime`) are printed beside the time. They decide nothing.
  - The measured commit is the final head with the macOS repair, not c6f990e42. The head is 43d130b1b4a043c64ff1b896a42526fc86ecfdb2; it differs from c27c047fc only in the changeset, so b-new stays. Both programs are built again, because the bench reads the cycles now.

## Before a second judged run (written 2026-12-24 17:55 UTC, before any new number)

- The first run (25 Dec, 02:41 KST, main 54357a0fb against c27c047fc) is "not passed". Its rules are in `rules-run1.md`, its numbers in `rounds.json` and `table.md`.
- New row "repaint with the lines in view, area 50 lines", default and named. Limit as for the other rows without a change of the text: at most +3 %, upper end. Approved by Audit through the coordinator.
- Reason: in the row "repaint, area 50 lines" the letters typed before it have moved the other lines out of view, so they are not drawn. That row stays and counts as before.
- The scroll row of the area has its lines in view (two letters are typed there). The bench now checks this for the page of both rows.
- All other rows, limits, rounds and the rule for the control stay. A second run needs Audit's word.

## Limit of two rows changed by Audit (written 2026-12-24 18:37 UTC, before any number after 24 Dec 18:33 UTC)

- Only "scroll, named, area 50 lines" and "repaint with the lines in view, named, area 50 lines": PASS when the upper end of the 95 % range is at most +3 %, OR at most 5 us per frame.
- Openly: this limit was set after the unjudged numbers of 25 Dec 03:29 KST had been seen (+2.85 us and +2.95 us against main for the three repairs together).
- Every other row keeps its limit, also the three default scroll rows (area, Latin 200, URL).

## Next unjudged run, fixed before it starts

- 20 rounds. Programs: main, a6cd53a8cef6a695e040c951a05eaa9753d86d90, the new head, main again as a control. Behind the quiet check, CPU 8. It judges nothing.
- Changed before the run, 2026-12-25 04:20 local, by the coordinator: the `main` side is the `main` commit that the branch merged (197284bf51b6c57de1de9feef7f1a67eb3bf9d83), built new, and it is the control too. a6cd53a8c is on the old `main`, so its column also holds what other PRs changed; it only shows the direction.
- Changed before the run, 2026-12-25 04:25 local, by the coordinator: no column for a6cd53a8c. Programs: main 197284bf5, the new head af9ec675c30298789fbc61107f40b27cb6ad1915, main again (a copy of the same program) as the control. Three programs, 20 rounds. A control off by more than 3 % = no answer for that row.

## The row "scroll, named, area 50 lines" (written 2026-12-25 after the unjudged run of 05:09 local; no limit changes)

- Its range is wide (2.15 to 10.65 us). The instruction counts show that lines are drawn anew during scroll frames. By reading: `main` drops the picture of a line that was not shown in the last frame, so a line that scrolled out and back is drawn again. A `<Text>` has the same rule.
- Instructions are counted before anything under 1 us is timed (Audit). The shipped profile (link-time optimisation, one unit) decides, not the bench's profile (coordinator).

## The unjudged run of 25 Dec 2026, 05:09:54 to 05:13:10 KST: the PC was not idle (written 2026-12-25)

- Another lane (d977) worked beside the rounds. Its own list, start of each command: 05:10:27 `git config` and a folder listing; 05:10:39 a `git push` and a `gh` call; 05:10:46 `gh pr checks`, `gh pr view`; 05:11:38 two CI logs downloaded at once, then `grep`; 05:11:47 `grep`, a wait of 55 s, `gh pr checks`; 05:12:48 a wait of 45 s, `gh`, one more log; between these its agent session. No build, no test.
- The rounds were only a look at the size of the step. They judge nothing, the code they timed is being replaced, and their numbers are quoted nowhere as a result (coordinator).
- The judged run needs a really idle PC: ask the coordinator first; every lane on the PC then says in writing that nothing of it runs.

## The second judged run (written 2026-12-25 07:05 KST, before any number of the repaired head)

Commits and programs
- `main` 197284bf51b6c57de1de9feef7f1a67eb3bf9d83 against the head 1eed817f4b63bc9268033ed068e68c17444cfffa. Built from a44b94267c092078478f179a6b8d830dcf3c29e1 and ed8fd83deb6846e281f261d033f0ba07fdac5445: each is that commit plus the same bench source (`examples/field_bench.rs`) and a counter that no timed row calls.
- **The profile is the shipped one, no longer unit-perf:** a cargo example with `--release`; panic, link-time optimisation and units are read from the compiler's command line. This holds for all rows. Both sides are built the same way.
- The earlier "shipped" count of `main` is withdrawn: it was a cargo test, which cargo builds without `panic = "abort"`, and it had line tables. The counts of +1,402 and +884 instructions a frame are of the bench profile.

Form
- 54 rows: the 52 of the first run and the two "repaint with the lines in view" added after it. All of them have a limit.
- Many frames in a sample: 1,600 for a repaint and a scroll (40 to 200 before), 80 to 400 for a click (40 to 200 before). A press keeps its 40 to 200 letters, because each letter makes the text longer. The scroll of a long line turns round every 300 steps, as it would reach the end.
- A round runs `main`, `main` again (the control) and the head; the order turns. The value of a row is the median of its sample; the difference is taken in each round.
- At least 30 rounds. After 30, 45, 60, 75 and 90 rounds only the control is looked at. The run ends when the control of every row that needs one is good, or after 90 rounds. The head's numbers are printed after the end only.
- The control is good when half of its 95 % range is at most 1.5 points and the range is within -3 % and +3 %. A row whose control is not good after 90 rounds is CANNOT ANSWER, which is never a pass.
- The range is the bootstrap of the first run (median, 4,000 draws).

Limits, all unchanged
- Default rows, and named rows without a limit of their own: upper end at most +3 %.
- Named "scroll, area 50 lines" and "repaint with the lines in view, area 50 lines": at most +3 %, or upper end at most 5 us a frame.
- Named press, the four short rows: upper end at most 0.5 ms more.
- Named long rows (url 2000, 10,000 letters) where `main` is at most 1 ms: the head's median is at most 1 ms; no control needed; more than twice `main`'s time is named. Where `main` is above 1 ms: at most +3 %.

Machine
- This PC only. A default field takes its font and its letters through DirectWrite here, our own engine for named fonts is another program part on macOS, and the first run and all limits are from here. The Mac mini has other lanes' work and would answer for macOS only.
- Logical processor 8, high priority, a hidden window that never takes the focus.
- Before: a written "nothing running" from every lane (the coordinator collects it), then `quiet75.ps1` says QUIET: at least 75 % idle and no process above 20 % of a core, three times in a row. The 60 % of the first run was for that run only (Audit). No build beside it. The run stops as soon as another window comes to the front; it is then NOT MEASURED, and the coordinator decides.
- One run. No repeat, no round dropped, no limit changed afterwards.
- `--try` runs one round before it, to see that both programs run; it prints the number of rows and the seconds, and no times.

- Added 07:17 KST, before any time was seen: the two programs lie in `programs\main` and `programs\head`, SHA-256 in `programs\sha256.txt`. The crate's build script gives its Windows manifest to host programs and tests, not to an example, so the same manifest text (common controls, PerMonitorV2) lies beside each program as a file. Both sides have it.
- Counts of these two programs (07:15 KST, shipped profile): default repaint rows +777 to +874 instructions a frame (+0.5 to +1.7 %), default scroll rows -70 to -2,184, named scroll of the area +4,938 (+5.5 %).

## First start of the second judged run: NOT MEASURED (25 Dec 2026, 07:25:27 to 07:29:35 KST)

- Stopped by the rule after 16 whole rounds: another window came to the front at 07:29:30. The 16 rounds are in `judged-2.json`: never opened, not used, neither the head's numbers nor the control's.
- A new start from round 1 is no repeat, because nobody has seen a number (coordinator, 25 Dec).

## The new start (written before it)

- On the coordinator's word, once every lane has cleared the PC, and after 5 minutes without input. Changed before the start, 25 Dec: no longer bound to 23:00, because the last input was about 21 hours old when the first start stopped. So a program changed the window, and the hour does not protect against that. 23:00 is the fallback. Files `judged-3.*`. Rows, form, limits and programs stay as written above.
- By day (Audit, 25 Dec, before the start): it begins only after 5 minutes without key or pointer input, and stops at once on any input; the watcher looks five times a second and ends the bench program. A start stopped by input has unopened rounds, is no failed try, and begins again from round 1 under the next name. Programs, rounds and limits do not change.
- The quiet check keeps 75 % idle, also with PcaSvc running. When it does not say QUIET within 30 minutes, nothing is measured and the coordinator is asked.
- The watcher now also writes which program came to the front (name and window class, no title) and how long ago the last input was. It still stops the run at every change, also without any input. If a program stops the run again, its name goes to the coordinator before a third start. At 07:29 that was not written down; the last input on this PC was then about 21 hours old, so it was not the owner's key or pointer.

## The new start, `judged-3`: NOT MEASURED (25 Dec 2026, 09:49:10 to 09:49:30 KST)

- Stopped by the rule after 1 whole round: `WindowsTerminal` came to the front, the last input was about 23 hours old. `judged-3.json`: never opened, not used.
- Likely cause, not proven: the scheduled task `DevDiskLRU`, every 5 minutes at second 28; both stops came 2 seconds after one of its starts. No third start without Audit.

## The third start, `judged-4` (written 25 Dec 2026 before it; Audit's yes and conditions)

- Tonight behind fdb5's Windows capture, on a new "start" from the coordinator. Rows, programs, rounds, control, limits and the machine stay as written above.
- **Rounds run only in the gaps of `DevDiskLRU`:** a round starts from 20 s after a start of the task until 40 s before the next (30 s before the planted program made a round longer). No bench program runs in the pause. Nobody pauses or changes the task.
- The script reads the task's real next start and its period anew at each gap; no fixed second. It asks the Task Scheduler's own interface, because `Get-ScheduledTaskInfo` prints the minutes a second time as the seconds here (09:54:54 for 09:54:28). It only reads. It also waits while the task still runs.
- **After each pause, and at the beginning, one warm-up of every program (`main`, head, the planted one).** It is never counted, whatever it shows; the script throws its times away without looking.
- Control and comparison use the same gaps; the order of the sides goes on turning inside a gap.
- **What stops it:** any key or pointer input at any time, also in a pause; a foreign window in front during a warm-up or a round, also between two rounds of a gap; the task starting during a round or a warm-up. In a pause the front window may change; the one in front when the next gap begins is the one that has to stay.
- If it stops a third time at another moment than the task's, there is no fourth start: the cause comes first.
- The bench window is hidden and does not come to the front. Nobody moves the pointer or closes or minimizes a window of the owner.
- No round is dropped, no limit moves. `judged-2.json` and `judged-3.json` stay unopened.
- Expected, with letters drawn and the planted program (one round 19.6 s of programs, measured 25 Dec 10:42 without a look at its rows): 30 rounds 12.1 to 14.5 min, 45 18.0 to 21.9, 60 24.0 to 28.4, 75 31.1 to 34.9, 90 37.1 to 42.3, plus at most 30 min for the quiet check.
- Added 25 Dec 2026, 10:03, before the start: the cause of the stop is now seen, not only likely. Watched at 09:54: `DevDiskLRU` started 09:54:28, `OpenConsole` and `WindowsTerminal` 09:54:32, `WindowsTerminal` was in front from 09:54:34.3 to 09:54:35.8. No rule above changes.

## The planted slowdown in the paint code (written 25 Dec 2026, before the start; Audit's condition for the hidden window)

- A fourth program, `programs\plant`: the head's bench commit and one more commit, built the same way (the commits stand in the last section). It is never part of a tree or a program that proves #1049.
- The plant: 6 us of work per frame in `paint_text_control`, the field's own paint code, run directly after its last visible line has been drawn. When the paint code does not run, the 6 us do not either.
- It runs last in every round, so the order of `main`, control and head stays as it was. It is compared with the head, by the same `verdict` as the head with `main`. The end of the run looks at the control only, as before.
- **Rows that have to show it: all 26 repaint and scroll rows.** There the frame does nothing but paint, or move and paint. In a press or a click other work is part of the time.
- **The size alone decides, in all 26 rows** (Audit, 25 Dec, before the start). With letters painted a row can take far more than 200 us; then 6 us is rightly under its limit. The row's own verdict is only printed beside it. The self-test proves that this verdict can say NOT PASSED for the plant.
  - **SEEN:** the whole 95 % range of (plant - head) lies between 3 and 9 us.
  - **CANNOT ANSWER:** not SEEN, but the range holds 6 us. The row is never a pass, also when its own rule says PASS. The other rows count.
  - **NOT SEEN:** the range leaves out 6 us, and it is not within 3 to 9. **Then the whole run counts for nothing.**
- **Fewer than 20 of the 26 rows SEEN: the whole run counts for nothing too.** In both cases the script prints no row of the head.
- The table prints the word for each of the 26 rows. No start unless `node pairs2.mjs --selftest` says 0 wrong.
- What it does not show: the bench times `window.draw` (the scene is built and painted into GPUI's lists), not the graphics card's work after it. That is so for every program here and in the first run.

## The window had no size: everything before is void (written 25 Dec 2026, before any new number)

- The bench's hidden window was never shown, so on Windows GPUI gave it no size (-2147483600 x -2147483600 px) and left out everything outside of that: every letter and every picture, on both sides. **All times and counts taken before are void:** the first judged run, the unjudged runs, `judged-2`, `judged-3` and the instruction counts. The first programs of `programs\sha256.txt` are not used.
- The bench now gives the window 400 x 300 px with `SetWindowPos` (no move, no activation, no order). The window stays hidden; the bench checks that. It stops with exit code 8 when GPUI does not then report 400 x 300, and `pairs2.mjs` checks the size again in each result.
- Proof before the start (`proof.mjs`, `proof.md`): with function names, how many letters are painted and how many of them are in the frame, in each of the 26 repaint and scroll rows, on both sides. In the default rows both sides must paint the same number.
- Programs, all with the same bench source: `main` 935cfd2d9d0a54b49ea958ae5238644f6faf3d91, head 729f67347ba473c234c9d0f5d2022f12fc6a4691, plant 8aa830fcbae19e21b163df1aeb66c12d95c03d39 (branches `keep/747-field-bench-main-2`, `keep/747-field-bench-2`, `keep/747-field-bench-plant-2`). Product code, rows, limits and rounds are unchanged. A row that is now over its limit goes to Audit with its range.
- **Nothing else of ours runs from the start to the end of the run** (Audit, 25 Dec, before the start; for every timed row): no build, no `git`, no `gh`, no disk count and no look by hand, also not from this lane. The script does not read the free space. **The load is written down as a record only** (coordinator, 25 Dec, before the start): after each round one read of the counters of all processors, in the script itself, without a new process; for each round `judged-4.load.json` says how busy the machine was in all and without processor 8, where the bench runs. It stops and drops nothing and is no limit. Between rounds the script only reads the task's next start (at a pause), and writes the times to its file. During the rounds only its own watcher runs (input and front window, five times a second), beside every program alike, as in the starts before.

## Four passes, a control-only run and at most 120 rounds (written 25 Dec 2026, 13:30, before any time with letters was seen; Audit's yes to all of it)

This section replaces what the earlier ones say about frames, rounds, length and programs. Rows, limits, the rule for a good control, the plant's rule, the gaps, the watch and the load record stay.

- **Why:** by a calculation from old noise (`power.md`) the plan with 90 rounds had a chance of about 0 to 5 % that every row gets an answer. No time of the repaired bench was read for it.
- **Frames, for all programs alike:** a program run goes four times over all rows, each time on new pages, and the value of a row is the median of all its frames. Repaint and scroll 1,600 (as before). Clicks 800 for the short rows and the URL, 400 for the area, 160 for 10,000 letters (before 200, 200, 100, 40). Presses from four pages instead of one, 40 to 200 on each: 800, 400 for the area, 200 for the URL, 160 for 10,000 letters. The planted program does one click a pass. The script checks the number of frames of each row and stops when one is off.
- **Rounds:** at least 30, at most 120. The control alone is looked at after 30, 45, 60, 75, 90, 105 and 120.
- **First the control-only run:** `main` against `main`, 30 rounds, the order turns, no head and no planted program in it. Same gaps, watch, warm-up, quiet check and idle PC. It judges nothing and its rounds are never added to the judged run.
- **Then `chance.mjs control-4.json`.** The judged run starts only when it says at least **90 %** for the whole table. It then starts without a new word. Under 90 % it does not start; Audit gets the rows that fail and the rounds each would need. The next section adds the rows that may be left out.
- **The method of the calculation, fixed before that run:**
  - Its only data are those 30 rounds. They come from the judged run's own program with its frames and passes. So the noise between program runs and the noise inside them are both in the values in their real size. Nothing is scaled, and no share between the two is assumed.
  - A made-up run is drawn from them in blocks of 5 rounds that follow each other, whole rounds with all rows. So rows that are loud together stay together, and a slow spell over some rounds stays one.
  - Nothing is centered: a real shift between two runs of the same program counts against the control.
  - It is looked at like the judged run and ends at the first look at which every control is good.
  - The table counts as answered when that happens by 120 rounds and, at that look, the 13 default repaint and scroll rows are quiet enough for the planted 6 us (range of control - `main` within -3..+3 us).
  - 2,000 made-up runs. The rounds a failing row needs: the first number up to 960 at which that row alone reaches 90 %.
  - Limits of it: 30 rounds cannot show a kind of noise that did not happen in them. For the 13 named repaint and scroll rows it cannot say whether the planted 6 us will be seen, because the head paints them in another way than `main`. It says nothing about the head.
  - Self-test of the script: 9 cases, 0 wrong.
- **Expected length,** planned with rounds of 29 to 34 s (an estimate until the programs are built): 30 rounds 18 to 23 min, 60 37 to 44, 90 56 to 65, 120 74 to 87, each plus at most 30 min for the quiet check.
- **End by 23:00:** the script does not start the judged run when 95 min from now would end after 23:00. Then it moves to tomorrow evening.
- **Programs,** the same bench source in all: `main` f5728e01c7fd2aa47fe11a91fa638aec0bbccb5a, head 129bb6fc418802e9f339b9f7387eea3f58148be1, plant af787f90aff09e458f8ecea3cb1879ff4479fbaa (branches `keep/747-field-bench-main-3`, `keep/747-field-bench-3`, `keep/747-field-bench-plant-3`). Product code is unchanged. The plant's code is the same file as before.
- **The proof of the letters is repeated with the new programs,** in all 26 repaint and scroll rows, before the control-only run (`proof.mjs`).
- The scripts check the sums of the programs and of the rules and scripts (`rules.sha256`) before each start.

## Rows that may be left out (written 25 Dec 2026, 13:40, before the control-only run; Audit's addition)

- When the whole table is below 90 %, `chance.mjs` leaves out rows, the loudest first, **at most four**, until the rest reaches 90 %. Then the judged run starts without a new word. When it does not reach it, nothing starts.
- The loudest is the row with the widest half width at 120 rounds, of the rows whose control fails in any made-up run. A row that never fails is not left out, because that would help nothing.
- **Only rows of a named font.** Every row with an absolute limit is one of them. Never a default row, whatever it does: not one of the 13 repaint and scroll rows, no click and no press. When one of those is too loud, there is no start and the rows go to the coordinator.
- A row left out is measured and printed all the same. It stops no look and gets no verdict; the table says "NOT MEASURED, too loud (half width x in the control-only run)". The PR text names it.
- The planted 6 us are looked at in all 26 rows as before, also in a row left out. The plant's rules do not change: 20 of 26 have to show it, and a range that leaves out 6 us voids the run.
- **The choice comes from the control-only run alone** (`control-4.left.json`, written by `chance.mjs`). `pairs2.mjs` reads it before the first round. After that no row is left out.
- **What stands in for a row left out:** shapings, layouts and allocations per frame, new against `main`, none higher (`counts.mjs`, from the proof programs, where each function keeps its name). A press or a click is counted with `field_bench calls "row=<row>"`.
- Self-tests added: one named row too loud = it starts without that row; one default row too loud = no start; also one of each = no start, four named = start, five named = no start.

## Our own processes (written 25 Dec 2026, 13:50, before the control-only run; Audit's addition for every timed row)

- Before the first pair, in the first gap, `pairs2.mjs` lists our own processes and does not start (exit 10) when one is not on the written list in `ours.mjs`. `judged4.sh` looks at the same list while it waits for a quiet PC. Both runs of tonight have it.
- Ours: our tools by name (cargo, rustc, node, git, gh, shells, tail, sleep, adb, our app windows and so on), every program in our folders and tool folders, and a browser that a program drives.
- The list, what has to be there: T3 Code with its monitor, tunnel and own git; its agents (`claude.exe`) and their e2e servers; the device farm's two services; the adb server; the build cache's server while no build uses it (coordinator, 25 Dec, before the start); a shell that an agent keeps ready for its next command, as long as nothing but such a shell and `conhost.exe` is below it (a shell that runs only bash's own commands looks the same); this run itself.
- The owner's programs are not ours, also when they start a `node` of their own (ChatGPT, Logitech), and also a shell in the owner's own window. The run does not stop for them by name, and nobody closes them. The load and input checks see them.
- It only reads and ends no process. Self-test: 19 made-up lists, one of them an unknown process of ours = no start.
