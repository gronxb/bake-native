# Rules for row (d) of #667 PR 2, written before any number of (d) (25 December 2026)

They replace the lines about (d) in `RULES-AD.md`. The limits are Audit's; what I added is marked. `main` (`old.apk`) against `97667d187` (`new.apk`), API 28, emulator, `ko-KR`, as text (`format()`).

**What was known before:** the warm run of the same day (`../pr2/WARM.md`, 24 rounds, for causes only). There `unit` took 0.0020 ms per number on `main`, and `97667d187` was 8.5 % faster [-14.3, -4.4]; `main` against itself gave -7.1 % [-17.1, +2.5]. (b), (c) and (a) had been seen too.

**What is timed:** numbers 2 to 100 of a list in a warm process: 60 lists, the first 10 dropped, the other 50 sorted, the 26th, divided by 99. Processes per side and pair (median counts): `unit`, `decimal`, `sign always` 3, `KRW`, `KRW name` 1. Every side of a pair is a fresh install; the order of the sides turns with each pair.

1. **`d-control`:** `main` against itself, 160 pairs.
2. **It chooses the limit for `unit`:** half width of the 95 % range at most 1.5 %: the limit is +3 %. Wider: +0.001 ms per number.
3. **The other rows:** a row that takes 0.03 ms per number or more on `main` has the limit +0.01 ms, with a control within ±0.005 ms. A cheaper row follows `unit`. In the warm run all five were cheaper than 0.03 ms.
4. **Control good:** with +3 %: whole range within ±3 % and middle value within ±1.5 %, as before. With +0.001 ms: whole range within ±0.0005 ms (added by me, half the limit, as Audit has it for the dear rows).
5. **Pairs of `d-verdict`:** `d.py` calculates them from the control, before the lease: 90 % chance that a side which is equal to `main` ends "within", for the row with a good control that needs the most, at least 160, an even number. If that needs more than one lease, the calculation goes to Audit first.
6. **Result:** median of the paired differences with its 95 % range (4,000 draws, fixed seed). Upper end at or below the limit: within. Lower end above it: OVER, that is red, the PR waits. Otherwise, or without a good control: CANNOT ANSWER. A row without a time: "no time could be measured".
7. **If `unit` is CANNOT ANSWER:** it passes on (c) with the counts, because there is no additional native call and no additional allocation per number (`counts/COUNTS.md`), and the PR text says so openly.
8. Each row also shows its middle difference for a list of 1,000 numbers.

- One lease and one boot for each part; 35,000 MiB or more before the lease opens, load at or below 8 before the first pair, first start of the app after the boot thrown away. Below 31,000 MiB the part stops with exit 76 and without a table.
- The list of our own processes is checked before the first pair by the script that holds the lease; it stops at an unknown one.
- One try each. No pair is repeated or added after a number was seen. A part that the disk stops counts as "not started" only if nobody has seen a number of it.
- Exit 0 means complete, not "within the limit".
- About 40 minutes for 160 pairs.
