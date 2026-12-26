# Rules for row (d) of #667 PR 2, written before any number of (d) (25 December 2026)

They replace the lines about (d) in `RULES-AD.md`. The limits are Audit's; what I added is marked. `main` (`old.apk`) against `97667d187` (`new.apk`), API 28, emulator, `ko-KR`, as text (`format()`).

**What was known before:** the warm run of the same day (`../pr2/WARM.md`, 24 rounds, for causes only). There `unit` took 0.0020 ms per number on `main`, and `97667d187` was 8.5 % faster [-14.3, -4.4]; `main` against itself gave -7.1 % [-17.1, +2.5]. (b), (c) and (a) had been seen too.

**What is timed:** numbers 2 to 100 of a list in a warm process: 60 lists, the first 10 dropped, the other 50 sorted, the 26th, divided by 99. Processes per side and pair (median counts): `unit`, `decimal`, `sign always` 3, `KRW`, `KRW name` 1. Every side of a pair is a fresh install; the order of the sides turns with each pair.

1. **`d-control`:** `main` against itself, 160 pairs.
2. **It chooses the limit, for each row on its own.** The `main` time of a row is the median over the 160 pairs of the side "old" of `d-control`. It is fixed with the control. No time of `d-verdict` changes it.
   - Half width of the control's 95 % range at most 1.5 % of the `main` time: the limit is **+3 %**. Control good: whole range within ±3 % and middle value within ±1.5 %.
   - Wider: the limit is **+10 % of the `main` time, never more than 0.001 ms** per number. Control good: whole range within half of the limit.
3. For `unit` the second limit would be about 0.0002 ms, with the control within 0.0001 ms. (Audit, 25 December 2026, before any number of (d); it replaces +0.001 ms for `unit` and +0.01 ms for dear rows.)
4. **If the control cannot do that, the row is CANNOT ANSWER.**
5. **Pairs of `d-verdict`:** `d.py` calculates them from the control, before the lease: 90 % chance that a side which is equal to `main` ends "within", for the row with a good control that needs the most, at least 160, an even number. If that needs more than one lease, the calculation goes to Audit first.
6. **Result:** median of the paired differences with its 95 % range (4,000 draws, fixed seed). Upper end at or below the limit: within. Lower end above it: OVER, that is red, the PR waits. Otherwise, or without a good control: CANNOT ANSWER. A row without a time: "no time could be measured".
7. **If `unit` is CANNOT ANSWER:** (c) and the counts (`counts/COUNTS.md`) stand in. The PR text then gives "+0.0026 ms per number as installed, about 2.6 ms for 1,000 numbers" and says that the figure for the compiled app is from a run for causes only.
   **`sign always`** was slower in (a). So right after the last pair of `d-control` the script counts objects and bytes on both sides, for `unit`, `KRW`, `KRW name` and `sign always` (`d-counts.txt`). It cuts the times off, so nobody sees a time of the new side before `d-verdict`.
8. Each row also shows its middle difference for a list of 1,000 numbers.

- One lease and one boot for each part; 35,000 MiB or more before the lease opens, load at or below 8 before the first pair, first start of the app after the boot thrown away. Below 31,000 MiB the part stops with exit 76 and without a table.
- The list of our own processes is checked before the first pair by the script that holds the lease; it stops at an unknown one.
- **What runs beside the row (Audit, 25 December 2026):** `beside.mjs` looks once before the first pair, after each pair (after the load is read) and between its two sides, never while a side runs; a part that breaks off gets one last look. Its line is the first line of the result.
  - **Agents (Audit, 26 December 2026):** a part starts only when no agent exists on the machine. The first look waits for that, at most 10 minutes; else the part does not start, says `NOT STARTED` and ends with exit 78. The same holds when, at the end of that wait, a program of ours that is not on the list runs, the load is above 8 or too little is free. A second device whose program is on the list is not refused: the rule that a lease has one device at a time covers that. A pair is marked when an agent exists at one of its ends or between its sides, whether it works or not; its processor time is only printed. An agent that comes and goes between two looks can be missed.
  - **`run5.sh` follows this verdict (Audit, 26 December 2026)** when only agents of the list were seen beside the part and `d.sh` ends with 0: the marks and the table are printed. After everything else that was seen it ends with 79 and nobody opens the output before Audit has decided.
  - Something of ours without load, or something not ours or not known: it marks its pair, and the pair stays. A program marks the pair in which it was first seen and the next one, also when it stays: then it is there for both sides of each later pair, and the control shows whether it disturbs.
  - Load of ours (a build, a test, an install, a bundle, one more device): the part is **void**. A program does not say whose it is, so a build that no lane of ours ran closes the part too and goes to Audit first. With the decision "not ours: ..." in `<part>-audit.txt` its pairs are marked and the part is judged twice like any other; every other decision leaves it void.
  - `judge.py` makes the verdict of all rows twice before anybody sees a number: with all pairs and without the marked ones. The same verdict holds, and both are printed. **Two different verdicts, or more than 15 % of the pairs marked: CANNOT ANSWER**, no table, exit 3, so that no next part starts. These lines go to the coordinator; only Audit's decision in `<part>-audit.txt` opens the table.
  - Of the control's two results each row takes the narrower limit and the larger number of pairs, and its control must be good in both.
  - A verdict does not start on a control without an answer. If a look fails, the part stops with exit 78 and without a table. The part starts only with the scripts of `beside.sha256`; the SHA-256 of their process list stands beside the result.
- **Is 160 pairs enough for a good control?** Calculated from the warm run (24 rounds, `main` twice, both sides taken as equal): `unit` 89 of 100 (half width about 1.8 %, so mostly the limit of 10 %), `KRW` and `KRW name` 100 of 100. For `decimal` and `sign always` there is no warm spread to calculate from.
- One try each. No pair is repeated or added after a number was seen. A part that the disk stops counts as "not started" only if nobody has seen a number of it.
- Exit 0 means complete, not "within the limit".
- About 40 minutes for 160 pairs.
