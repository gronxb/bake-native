# Rules for the two cost rows of #1137, written before the start (25 December 2026)

Base: `97667d187` (#667 PR 2). Head: `adc2e2573` (the merge of #1137 with it). API 28, emulator, timed from JavaScript with `performance.now()`.
The base is PR 2 and not today's `main`, because PR 2 lands first and is faster: against today's `main` it would hide a loss of #1137.

Both APKs have the same host, the same app and the same bench. They differ only in Hermes' Intl code (`libhermesvm.so`) and in `BakeNativeIntl.kt`. The rest of the host is older than the head (`5500b710a`); it takes no part in `Intl`.

| Row | What | Limit, whole 95 % range |
|---|---|---|
| 1 | `ko-KR`, head against base: the first formatter and number of a process; the list of 100 with it; each later formatter with its first number | at or below +3 %. For the first two parts, which hold the first number of a process: at or below +3 % **or** at or below +0.5 ms |
| 2 | `zh-TW` above `ko-KR` in the same process of the head: the first formatter and number of each language; each later formatter with its first number | at or below +0.1 ms |

- **Three leases (coordinator, 25 December 2026, before any number): `ko-control`, `ko-verdict`, `zh`.** 160 pairs in each. In each pair both sides are installed fresh, and the order of the sides turns. After an install the app starts once; that start is recorded and not judged.
- Row 1: three processes per side and pair, their median. Nothing used `Intl` before, so making the list of locales is in the first number. "Later": median of 200 formatters after 100 that do not count.
- Row 2: the head alone, installed twice in each pair, as side a and side b. The order is fixed: a before b in odd pairs, b before a in even ones, so neither half is always in the same place. On each side one process with `zh-TW` first and one with `ko-KR` first, and which of the two starts turns after every second pair. The value of a side is the mean of its two differences, the value of a pair the mean of both sides.
- **Row 2 has its control inside:** side b minus side a, whole range within ±0.05 ms. Otherwise CANNOT ANSWER. `en-US` ran before, so the list of locales is not in it.
- `zh-Hant-TW` is not timed any more (coordinator, 25 December 2026, before any number). It was for information only. Its texts are still checked, and the PR text names this.
- Every process waits half a second after its first screen, so that the start of the app does not run beside the clock.
- Control of row 1: base against itself, complete before the verdict starts. Good: whole range within ±3 % and middle value within ±1.5 %. For the two parts with the first number of a process: whole range within ±3 % **or** within ±0.25 ms, and the same middle value.
- **The +0.5 ms and the ±0.25 ms were added by Audit after the first version of these rules, and before any number of #1137 was seen.**
- Upper end at or below the limit = within; lower end above it = OVER; otherwise CANNOT ANSWER. Where there are two limits, one is enough for within, and OVER needs the lower ends above both. A control that is not good = CANNOT ANSWER. It is no pass and it is final.
- The result is the median of the paired differences with its 95 % range (4,000 draws, fixed seed).
- **One lease and one boot for each part, as for #667; added before any number of #1137.** After each boot nothing is timed until the load of the machine is at or below 8, and the first start of the app after the boot is not judged. Control and verdict run on boots of the same system image; each compares its pairs inside itself.
- **The machine is read by the row's own script, between two pairs and never during one** (`machine.py`: load and free space, into `cost/<part>-machine.txt`). Nothing else reads them beside a row. Below 31,000 MiB the part stops with exit 76 and prints no table. A part starts only with 35,000 MiB or more, read before the lease opens (`START=31000` in the lease).
- **What of ours runs beside the row:** `beside.mjs` looks once before the first pair and once after each pair, after the load is read and never inside a pair; a part that breaks off gets one last look. Its last line is the first line of the result. Any line that does not start with "nothing of ours was seen beside it" is an alarm: no table is printed, the line goes to the coordinator, and nobody opens the numbers before Audit's decision is in `<part>-audit.txt`. A verdict does not start on a control with an open alarm. If a look fails, the part stops with exit 78 and without a table. An alarm ends with exit 3, so that no next part starts. The part starts only with the two scripts of `beside.sha256`; the SHA-256 of their process list stands beside the result.
- **Is 160 pairs enough for a good control?** `chance.py` draws pairs from the runs of #667, both sides taken as equal. The aim is 90 of 100.
  - `ko-control`: first formatter and number **41 of 100** (half width 5.0 %, spread of `decimal` in row (a), PR 2's side, wall time); list of 100 **55 of 100** (4.5 %, same source); each later formatter **78 of 100** (1.7 %, `KRW` in the warm run). In the first two the middle value within ±1.5 % fails, not the whole range within ±0.25 ms.
  - `ko-verdict`: it needs the same control and has the same spread.
  - `zh`: first formatter and number **0 of 100** (half width 0.23 ms against 0.05 ms). This takes the two languages as independent first numbers of row (a), so it is an upper estimate: this step itself was never timed. Each later formatter 100 of 100 (0.001 ms, warm run).
  - **Three of the five are clearly below 90. Audit decides before a lease; nothing was changed for it.**
- A part that the disk stops counts as "not started" only if nobody has seen a number of it. Then its file is put aside unread. Otherwise it is final.
- One try each. No pair is repeated or added after a number was seen. Exit 0 means complete, not "within the limit".
- Times are wall time, because JavaScript has no CPU clock. The load must be at or below 8.
