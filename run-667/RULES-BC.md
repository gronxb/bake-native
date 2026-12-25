# Rules for rows (b) and (c) of #667 PR 2, written before the start (25 December 2026)

`main` (`old.apk`) against `97667d187` (`b.apk`), API 28, emulator. Both APKs are those of the cause run of the same day; the hashes are in `bc.sha256`.

**These rules were chosen after the cause run (144 processes, `unit` only) had been seen.** Its numbers do not count here. The limits and the use of the control in (b) are Audit's.

## What is measured
Each of numbers 2 to 100 in a new process: a process starts, writes one number, then the next 99 with the same options. The value of a process is the wall time of those 99 divided by 99.
Rows: `unit`, `KRW`, `KRW name`, `decimal`, `sign always`, language `ko-KR`, as text (`format()`).

| Part | The app is | Processes per side, pair and row | Limit |
|---|---|---|---|
| (c) | as installed, no profile applied | 1 | new minus old at or below +0.01 ms per number |
| (b) | compiled by Android with the app's own profile (`speed-profile`) | 3 for `unit`, 2 for the others; the median counts | at or below +3 % |

- 160 pairs in each part, the order of the sides turns with each pair. Every side of a pair is a fresh install.
- Each part runs `main` against itself first (the control), then `main` against `97667d187`. A verdict does not start without a complete control.
- The result is the median of the paired differences with its 95 % range (4,000 draws, fixed seed). (c) in ms, (b) in %.

## Verdict
**(c)** Control good: its whole range is within ±0.01 ms. Then: upper end at or below the limit = within; lower end above it = OVER; otherwise CANNOT ANSWER. A control that is not good = CANNOT ANSWER.

**(b)** *e* is the largest distance of the control's range from 0.
- The control ends the row when *e* is above 6 %, or when its middle value is outside ±1.5 %: CANNOT ANSWER.
- Within: upper end + *e* at or below +3 %. OVER: lower end - *e* above +3 %. Otherwise CANNOT ANSWER.
- CANNOT ANSWER is final for (b). Audit then decides with the counts and with (c).
- Reason: with 160 pairs the control itself has a half range of about 3 %, so "the control within ±3 %" would have ended the row almost always, whatever the code does.
- This form holds for row (b) of #667 only.

## Proof for (b)
Before it: the APKs carry the profile rules of the library, and our number code is in them (`profile.py`): 2,628 of 2,755 of our methods for `main`, 2,701 of 2,806 for `97667d187`. In two starter apps, both from `main` without PR 2, all of our methods.
On the device `bc.sh proof` counts what `speed-profile` compiled of our code on both sides, against the state as installed. (b) runs only if `numberFormat()` is compiled with the profile and not before, and more than 1,000 of our methods are, on both sides. Otherwise only (c) counts.

## The run
- Order: `c-control`, `c-verdict`, `proof`, `b-control`, `proof` again, `b-verdict`. One try each, no pair repeated or added after a number was seen.
- **(b) has one lease and one boot for each part. Added after the table of (c) had been seen and before any line of (b) existed; the reason is the space on the machine. No limit, row or number of pairs changes.**
  1. Control and verdict run on two boots of the same system image. Each compares its pairs inside itself.
  2. After each boot nothing is timed until the load of the machine is at or below 8. The first start of the app after the boot is thrown away, in both parts; it is kept in a file of its own (`b-control-first-start.txt`, `b-verdict-first-start.txt`) and is in no table.
  3. A part that the disk stops counts as "not started" only if nobody has seen a number of it. Then its file is put aside unread. Otherwise it is final.
  4. `proof` stands in each lease, before the part: first lease `proof`, `b-control`; second lease `proof` with `OUT=bc-2`, then `b-verdict`. Both proofs must end with "(b) can run"; `b-verdict` refuses to start without the second one.
- **The machine is read by the row's own script, between two pairs and never during one** (`machine.py`: load and free space, into `bc/<part>-machine.txt`). Nothing else reads them beside a row. Below 31,000 MiB the part stops with exit 76 and prints no table. Before the first pair the same limit of 31,000 holds (`START=31000`).
- **Space at the start: 35,000 MiB or more, read before the lease opens.** This replaces "32,700 MiB with the emulator up": the last lease had 32,902 MiB after 10 minutes, so 32,700 would probably have refused the part although it can run. Changed before any number of (b), (a) or (d) had been seen. A part that the stop ends has no table and is no result.
- **The first `proof` on a device (25 December, 12:33) read nothing: four empty dumps, exit 1, and no pair of (b) ran.** The try of (b) is unused. Its files are in `bc-proof-1233/`. Before that the proof had run only against a made-up device. Since then an empty dump ends the proof with the error text of `oatdump`. The cause, found in a lease without a timed row: the compiled file names its dex file `base.apk` without a folder, so `oatdump` finds the methods only when it runs in the folder of the app. It now does, and a dump counts only when it is not empty and `oatdump` ended with 0. On that device `main` with the profile had 2,578 of 2,842 of our methods compiled, `numberFormat()` among them. The tries of that lease (`bc-try`, `bc-try-2`) count for nothing; each part of (b) has its own proof on its own boot.
- A missing line makes the part incomplete: no verdict from it.
- Exit 0 means complete, not "within the limit". The table has the verdict.
- The package is uninstalled at the end, also after a stop.
- Rows (a) and (d) are a second run with their own APKs and their own control. No number of this run changes a rule of that one.
