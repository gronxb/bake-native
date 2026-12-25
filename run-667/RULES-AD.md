# Rules for rows (a) and (d) of #667 PR 2, written before the start (25 December 2026)

The limits and the conditions for the controls are Audit's.

`main` (`old.apk`) against `97667d187` (`new.apk`), API 28, emulator. Both APKs are built from one source; only the number formatter differs. They are not the APKs of rows (b) and (c), because those do not print these two times.

**These rules were chosen after the warm run and the cause run of the same day had been seen.** Their numbers do not count here. No number of the run of (b) and (c) changes a rule here.

Rows: `unit`, `KRW`, `KRW name`, `decimal`, `sign always`, language `ko-KR`, as text (`format()`).

| Part | What | Processes per side, pair and row (median counts) | Limit, whole 95 % range | Control good |
|---|---|---|---|---|
| (a) | first formatter and first number of a new process, as installed, CPU time of the thread | 3 | new minus old at or below +1 ms | whole range within ±0.3 ms |
| (d) | numbers 2 to 100 of a list, warm process | `unit`, `decimal`, `sign always` 3, `KRW`, `KRW name` 1 | at or below +3 % | whole range within ±3 % and its middle value within ±1.5 % |

- Beside (a): the wall time of the first number, median of `97667d187`, at or below 4 ms for `KRW`, `KRW name`, `decimal`, `sign always`. For `unit` it is only reported.
- (d) in one process: 60 lists, the first 10 dropped, the other 50 sorted, the 26th. Each list starts with a new formatter; the first number is not timed.
- 160 pairs in each part, the order of the sides turns with each pair, every side of a pair is a fresh install.
- `main` against itself first. A verdict does not start without a complete control.
- The result is the median of the paired differences with its 95 % range (4,000 draws, fixed seed).
- Upper end at or below the limit = within; lower end above it = OVER; otherwise CANNOT ANSWER. A control that is not good = CANNOT ANSWER. CANNOT ANSWER is no pass, and it is final.
- The ±0.3 ms were estimated from wall times, because no CPU times existed. If the control misses them, that is CANNOT ANSWER and no reason for a wider number.
- **One lease and one boot for each part, as for (b); added before any number of (a) or (d).** After each boot nothing is timed until the load of the machine is at or below 8, and the first start of the app after the boot is thrown away (`ad/<part>-first-start.txt`). Control and verdict run on boots of the same system image; each compares its pairs inside itself. No profile is applied in (a) and (d), so they need no proof.
- **The machine is read by the row's own script, between two pairs and never during one** (`machine.py`: load and free space, into `ad/<part>-machine.txt`). Nothing else reads them beside a row. Below 31,000 MiB the part stops with exit 76 and prints no table. Before the first pair the same limit of 31,000 holds (`START=31000`).
- **Space at the start: 35,000 MiB or more, read before the lease opens.** This replaces "32,700 MiB with the emulator up": the last lease had 32,902 MiB after 10 minutes, so 32,700 would probably have refused the part although it can run. Changed before any number of (b), (a) or (d) had been seen. A part that the stop ends has no table and is no result.
- A part that the disk stops counts as "not started" only if nobody has seen a number of it. Then its file is put aside unread. Otherwise it is final.
- Order: `a-control`, `a-verdict`, `d-control`, `d-verdict`. One try each. No pair is repeated or added after a number was seen.
- Exit 0 means complete, not "within the limit". The package is uninstalled at the end, also after a stop.
- Estimate: about 40 minutes for each of the four parts.
