# A core row: one commit of `main` against one or two others, on the Mac mini, without a phone

Measuring branch only, never merged. The three programs of `1176/` compile on the Mac mini at `f0cdf0c16`; the pages as they are now, and the three programs that count, have not been compiled. The programs of `1276/` and `980/` have not been compiled either.

```sh
pnpm exec vitest run benchmarks/core-row     # 17 tests
LANES=<list> bash benchmarks/core-row/row.sh benchmarks/core-row/1176 <new folder>
```

To see only whether everything compiles and counts, without the quiet part (a new folder, and none of it is used later):

```sh
mkdir <new folder> && ~/.bake-slots/slot heavy -- bash benchmarks/core-row/row.sh "$PWD/benchmarks/core-row/1176" <new folder, absolute> build
```

Both parts apart, when the builds have to be ready before the lease. The folder is new, and the timed part takes the programs that the first line built:

```sh
mkdir <new folder> && ~/.bake-slots/slot heavy -- bash benchmarks/core-row/row.sh "$PWD/benchmarks/core-row/980" <new folder, absolute> build
LANES=<list> MOUNT_STARTS=<results of run-980-ios.sh row>/main ~/.bake-slots/slot bench -- bash benchmarks/core-row/row.sh "$PWD/benchmarks/core-row/980" <the same folder> timed
```

`MOUNT_STARTS` is only for `980/`: its limits come from that folder.

Start it in a clean checkout of this branch, straight from the shell. It does everything else itself.
`<list>` is an absolute path to the list of the lanes on this machine, as `../text-mount/beside.mjs` describes it. It stays on the machine. Without it, or when a file on it cannot be read, nothing starts.
The owner's programs are in two more lists on the machine, `~/.bench-host/owner-programs.txt` for `own.py` and `~/.bench-host/quiet-exceptions.txt` for the quiet check. No file of this branch names one. The report has the SHA-256 of the three lists, not their content.

## A new row

A folder beside `1176/` with three files:

| File | What is in it |
| --- | --- |
| `row.mjs` | the title, `main` and one or two other commits with their full SHAs, and the pages that decide. `limitUs: { <page>: <number> }` is optional: for that page the limit is so many us more for one item, in place of 3 %. Without a number nothing starts. `elseCounted: [<page>]` is optional too: when the trial needs more than 168 rounds only because of these pages, the others decide by time, and for these a count decides that may not be above the one of `main`. It needs `countPatch: { <file>: [[from, to, places]] }`, which puts the counter into each side. `countNote` says in the answer what the count leaves out, and `countExpected: { <page>: <number> }` what `main` should have: another number is said before the trial and stops nothing |
| `pages.rs` | `PAGES`: for each page its name, its number of items and one function that returns times in ms. `once()`: runs one time on `main` alone, each line `SAY <text>` goes into the report. It may be empty. `count()`: with the counter in, `COUNT <page> <most> <fewest>` of its changes for each page in `elseCounted`. It may be empty as well when there is none |
| `rules.md` | what is timed and which limit holds, written before any number |

Each `.rs` file of the folder goes to `bake-core/tests/core_row/`. `crate::support` is `tests/support` of the side that is built. A page makes its own document and its own host, warms up, and checks what it drew: a wrong result has to stop the program.

## What happens

1. In the heavy slot: a release build of each side with the same pages. Two equal programs stop it. With `elseCounted`, each side is built once more with the counter, and those programs run once here. They are never timed, and the timed ones have no counter.
2. In the bench slot: `cleaned.py wait`, then `~/.merge-keeper/quiet`, then the check for a quiet machine, then `own.py`. The file is removed at the end, also after an error. When it is already there, nothing starts and it stays.
3. `once()` on `main`, whose lines are printed at once, then a trial of 24 starts of `main`. From its spread `chanceAfter` takes the least number of rounds, from 24 to 168, with a chance of 90 % that the control is good and a side without a real difference says "ok". That is for each page and side, with the widest spread of the deciding pages. The number is printed before the first round. It is planned for 3 %, also for a page in `limitUs`: when that limit is less than 3 % of the page, "cannot answer" is more likely. When the rounds do not fit, none starts, except that the pages in `elseCounted` stop deciding by time first.
4. The rounds: `main1`, `main2` and the others in orders in which each run has each place, and follows each other run, equally often. All of 2 to 4 takes 19 minutes at most.

## The answer

Each side is compared with the mean of both `main` runs of its round. The control is `main2` against `main1`. Ranges are 95 %, a bootstrap over the rounds. For each page the report also has the added us for one item. A page in `limitUs` is judged by these us, and only its control by %.

| Answer | When | Exit |
| --- | --- | --- |
| ok | the control's range is at most 3 points wide and within -3 % and +3 %, and the whole range of the side is at the limit or below | 0 when all are ok |
| ABOVE | a good control, and the whole range of the side is above the limit | 1 |
| CANNOT ANSWER | anything between, a control that is not good, too many marks, or not enough time | 2 |
| VOID | a build, a test, an install or a device ran beside it. No number is shown | 3 |

6 is "not started". Any other one: it broke off, and there is no result.

## Alarms

`marksOf` and `judgedTwice` of `../text-mount/beside.mjs`, the same for every timed row. After each round the script asks `own.py` and `cleaned.py`.

- A program that `own.py` does not know marks its round and the next one. If it is a build, a test, an install or a device, the row is void. After the audit decided that it was not ours, `node benchmarks/core-row/rows.mjs decided <row> <folder>` judges the same rounds again.
- The owner's cleaning job marks its round. A turn of a lane does too.
- The answer is made with and without the marked rounds. If the two differ, or if more than 15 % are marked, the row cannot answer.
- A program that starts and ends inside one round is not seen.

## Where the parts come from, unchanged but for the first

| Files | Commit |
| --- | --- |
| `../text-mount/`, the six files that `rows.mjs` needs | `cb7317ecc75cc1c9d279cf9e4707ad26d4e7b2f9`, but `beside.mjs` also leaves out the standing services and keeps the parents of a mark |
| `../host-check/own.py`, `lib.mjs`, their tests and `quiet.sh` | `913254386ba69e260fd74606fe518e40efc0e9fc`, `bench-mini/` |
| `../host-check/cleaned.py` and its test | `fdabec19aaa4e1575b3588724964b9e798ee7da3` |
| `../host-check/hold-merges.sh`, `quiet.mjs` | `8dc17a6424e4a7d7f5485344d9526261fdc41c48`, `bench-mini/` |

`<folder>/report.txt` is the report. Every single time is in `trial.jsonl` and `rounds.jsonl`. There each mark of a program also has `parents`: the names of what started it, the nearest first, at the moment it was seen. The report leaves them out, because one can be a program of the owner.
