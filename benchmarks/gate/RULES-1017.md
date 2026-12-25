# Rules for the time rows of #1017

Decided by the audit before any number was seen, given through the coordinator on 24 Dec 2026, 18:20 UTC.

- Bench: `gate.py boxes` of this kit at `1417fd97d513f40fca1881cdfb6efef54eef2013`. The next commit changes only this file.
- Base `3e9004891cee367e7783e73a72c8de45d64ddba8`, head `d8f4b939c9946823fe77535b3a14a54175b98173`, iOS simulator. The number of pairs: see below.

| Row | One sample | Limit |
| --- | --- | --- |
| `inline` | 200 boxes in text with a color per side and round corners get another background | upper end of the 95 % range of (head − base) at most **1 ms** for all 200 |
| `inline-plain` | the same 200 boxes without a border and corners | whole 95 % range at most +3 % |
| `mount` | first mount of 1,000 plain boxes | whole 95 % range at most +3 % |
| `change` | one new background among the 1,000. `set_style` hands it to the host at once | whole 95 % range at most +3 % |

- Order: these rules, then compile, then base against base, then base against head.
- If the bench is repaired after the first number, base against base runs again.
- The control of each row counts in %, also that of `inline`: at most 3 points wide and within 3 % of 0. Otherwise the row says "CANNOT ANSWER". This is the rule of the kit.
- `inline` above 1 ms goes back to the audit. Its number goes into the text of the pull request.

## Changed on 25 Dec 2026, before any number counted

The trial run failed the checks of the bench on both sides. Nothing was measured, no control had run, and the limits above stay as they are.

- `inline`, `inline-plain`: the first change wrote the color the boxes already had. And a paragraph whose box reaches beyond its line draws in a layer that the bench did not ask. Now the host's own count has to say that every sample drew every paragraph once, and the paragraphs are in a window.
- `change`: 0 host calls in the commit are right, because the write before it has already reached the host. That write is timed. The check is now the color of the view.
- **Trial first:** one run on each side. The `DRAWN` lines and the host calls have to be the same on both sides, or the difference is explained before anything else runs. Its times do not count.
- **Pairs:** the control runs with 20 pairs instead of 40. Its last line says how many pairs the widest row needs. If that is above 20, the control runs again with that number in a new results folder. The comparison takes the number of the last control. It is written down before the comparison starts, and does not change after that. Above 40, it goes back to the coordinator first.

## New pair, 25 Dec 2026, before its build

Neither side of the first pair has #1096's repair. In a Release build both lose the boxes inside a text, which `inline` and `inline-plain` measure. No number of these rows has counted.

- **Base:** `f1c8ef630f7fd86db8ec474ec03689b785ab753a`, `main`.
- **Head:** `e0eb7d13a511646bab46d07414f2c28d84cb4df5`, #1017's head `cf4deb0b2486188299b15fe1537752fc090e692a` merged with that `main`, without a conflict. Its iOS change is the same as in the first pair.
- **Bench:** as in `1448501ce55d65701b18976793671e1701c6103a`. Rows, limits and the 20 pairs of the first control stay.
- **Trial:** both sides must print `marked=40 times=[440]` for `inline` and `inline-plain`, and the same `DRAWN` lines and host calls. Otherwise nothing is measured.
- **One job on one boot:** control, its one repeat and comparison. Another boot voids them before the numbers are read.

## Added on 2026-12-25 12:25, before the first timed row

- **Nothing else of ours runs from the start of a timed row to its end** (audit): no fetch, no `du`, no dry run, no watcher, and nobody looks by hand.
- The row's own script reads the load and the free space, before each pair and never during one, without starting a program. Below 110 GB free the row ends and does not count. The load beside a start is the one read before its pair.
- **Lock:** `slot bench`, `~/.merge-keeper/quiet` and `~/.disk-keeper/lock`. `quiet.sh` takes the two files before the row and gives them back after it, also after an error.
- Known rest, because it belongs to the queue: each command that waits in `slot` looks at the queue now and then, together about 3 % of one core. It is the same for both sides.

## Pairs, added on 2026-12-25 13:32, before the first timed row (accepted by the audit on 25 Dec 2026, before any number)

- **The first control runs with 28 pairs, not 20.** Calculated from older controls of rows like these: with 20 pairs a control without a real difference passes in about 78 %, with 28 in about 94 % (without `mount`).
- `mount` is the row that may need more. If the control asks for more than 28, it runs once more with that number, up to 40. Above 40 it goes back to the coordinator. Limits stay.

## If the control asks for more than 28 pairs, added on 2026-12-25 before the first control (audit)

- **Planned: all in the first job,** on its one boot: the second control with that number, then the comparison. A start of this bench takes about 12 seconds, so 28 pairs need about 11 minutes and 40 pairs about 16.
- **Only if the time of the first job does not suffice,** the second control and the comparison run in a second job directly behind it:
  1. It checks at its start that the boot time of the simulator and the installed programs are the same. Otherwise it does not start.
  2. Nothing else runs on the machine between the two jobs, and the check of our own processes (`own.py`) runs again.
  3. The second control and the comparison are both in the second job. The comparison is judged only against that control.
  4. The number of pairs is fixed when the first job ends, before the second one starts.
  5. The pairs of control and comparison are mixed if the kit can do that without new code that needs its own test. It cannot, so the control comes first.
  6. There is no third job. If it does not fit, counts decide.
- **Cleaning job of the machine:** it runs every 30 minutes and is left alone. The row's own script reads one thing, the change time of its log, before the start and between two pairs (`benchmarks/host-check/cleaned.py`). When it has changed, that is written beside the pair. No pair is dropped for it, and it can only turn a verdict into "cannot answer". A part that fits between two runs begins just after one, when the time of the job allows it. That wait lasts 35 minutes at most, then the part starts anyway and says so. If the time cannot be read, the row prints "not known" and does not wait.
  Limits: the time says when the job last wrote its log, not when it began, so "just after" means after its last line. It is not read after the last pair, so a run beside that pair is not marked.
