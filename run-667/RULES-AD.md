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
- Order: `a-control`, `a-verdict`, `d-control`, `d-verdict`. One try each. No pair is repeated or added after a number was seen.
- Exit 0 means complete, not "within the limit". The package is uninstalled at the end, also after a stop.
- Estimate: about 40 minutes for each of the four parts.
