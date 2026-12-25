# #1176 against main: time of 1,000 new rows under a `:first-child` rule on Android

Written before any number. Nothing of it has been built or run yet, also not the tests of the kit's new files.

**The question:** does a list get slower because #1176 notes each change of its children? The limit is +3 %.

## What is compared

| Side | Commit | Is |
| --- | --- | --- |
| `main` | `99f3771b9af16c2cfb6a013ed5c940d4a919a118` | the `main` that #1176 has merged |
| `new` | `f8c91f5495de024e4909f225676f3ef290aaf650` | the head of #1176. Its second parent is the commit above, so the two differ only in #1176: 17 files |
| `planted` | made from `keep/1176-planted`, SHA below | the `main` side with about 10 % more time |

- **Page:** `text-first-remount`. A list of 1,000 rows, each with one word, and the rule `.row:first-child { background: #ffcc00 }`. The list stays, and all its rows are replaced by new ones with new words, 60 times in a block.
- **What is timed:** `remountMs`, the CPU time of the app's main thread for one such change: script, taking out 1,000 rows, putting in 1,000, styles, layout, views and drawing. The mean of all changes of one start.
- **Why not the first mount of the app:** #1176's new work does not run there. It returns at once while no style pass has made the index of the rules (`note_child_change`). A row of `firstCommitMs` would say "ok" and prove nothing about it. This is read in the code, not measured.
- **What the page makes smaller:** the old rows are taken out in the same time, so a cost that only comes with putting in is a smaller part of it. Taking out is noted by #1176 too.
- **Not in this row:** one row put into a long list that stays. There #1176 asks the old rows again, and the rest of the work is small. That is a row of its own.

## Kit

`benchmarks/text-mount` at `e1cdd782794e6dd34b39403a84c3d14ecea5bf5c`, the kit of #1008, with one more page, `TRIAL_PAGES` for `trial.mjs`, and `marks.mjs` for the alarm rule below. The two pages of #514 stay as they are.

Three APKs, `build.sh <checkout> <out> android`, all with this kit and the same `REMOUNT_BLOCKS`:

1. `main` with `REMOUNT_BLOCKS=3`, for the trial.
2. After the trial, with the number of blocks that it chose: `main` again if that is not 3, `new`, and `planted`.

`diff` of the sides' `android-pages.sha256` prints nothing. #1008's APKs cannot be used: they stand on another `main` and do not have the page.

Before the first build, on the machine that measures: `pnpm exec vitest run benchmarks/text-mount`. All green, with 1 new test in `rows.test.ts` and 4 in `marks.test.ts`.

## Part 1: the trial, without a verdict

The spread of this page is not known. `TRIAL_PAGES=text-first-remount node trial.mjs run <out-main> <results>`: 12 starts of `main`, each with three blocks.

- It gives the spread of a pair, the seconds of a run, and for 60, 120 and 180 changes the rounds that two leases hold, with the chance that the control is good and that a row without a difference says "ok".
- **The row runs only if the chance of "ok" is 90 % or more.** This chance includes a good control. Otherwise no time is taken, and it goes back to the audit.
- Estimated by hand from the kit's table for `mount`: about 6 x spread² rounds. 24 rounds are then enough up to a spread of 2.0 %, 36 up to 2.4 %. `trial.mjs` decides, not this line.
- Picture: the first row is yellow, no other one is, and each row has one line.
- None of its times counts for the row. Three numbers go into the table below, before any other side runs:

| From the trial | Value |
| --- | --- |
| Blocks, and rounds in two leases | not known yet |
| Planted work for each row: `remountMs` x 0.10 / 1,000 | not known yet. SHA of the planted side: not known yet |
| Load limit: 2 x the median of the 12 loads in `trial.jsonl` | not known yet |

## Part 2: the row

`rounds.mjs`, two leases, each on one boot. A round is `main`, `main`, `new` in changing order, and every second round has `planted` too. The control is the second `main` against the first.

**"ok" needs all of these:**

- The control's 95 % range is at most 3 points wide and within -3 % and +3 %.
- The middle of `planted` is between +7 % and +13 % in each lease, and its whole range is above +3 %.
- The whole 95 % range of `new` against the mean of both `main` runs is at +3 % or below.

"CANNOT ANSWER" is not a pass. Nobody looks at a number before the last lease. No lease runs twice, and there is no other one after a look. A row that is short by more than 10 % of its rounds is void.

## The alarm rule

`node marks.mjs <plan.json> <results> <load limit>` gives the answer. Load is the machine's load, read before a round and before the next one. The last round of a lease only has the first of the two.

| Seen in a round | Then |
| --- | --- |
| Something of ours, load at or below the limit | the round is marked |
| Load above the limit, nothing of ours | the round is marked |
| Something of ours, and load above the limit | the row is void, and no number is printed |

- The answer is given with and without the marked rounds. Both have to be "ok". If the two differ, there is no answer, and the audit decides.
- Without them, a marked round counts as missing. So more than 10 % of them leave no second answer.
- A look that failed counts as something of ours.

## Time and space

| Part | Minutes, with 5 for the start | Plus 25 % | Space at 80 MB a minute |
| --- | --- | --- | --- |
| Trial | 19 to 26, for 0.2 to 0.4 s of work in one change. Estimated | 24 to 33 | 1.9 to 2.6 GB |
| Each of the two leases | 37 at most, set by `trial.mjs` | 46 | 3.7 GB |

- **A lease starts at 34,600 MiB or more.** That is the stop at 31,000 MiB and 3.7 GB. `rounds.mjs` itself only asks for 34,000, so the lane reads it before the lease.
- The builds are not in these times. They end before a lease opens, and the free space is read after them.
- A change that takes more than about 0.8 s ends the trial with "late". Then this page is too long for the kit, and it goes back to the audit.

## Order

1. The kit's tests, the build of `main`, the trial. The three numbers go into the table above.
2. `planted` gets its number in one commit, then the builds of `new` and `planted`. The SHAs go in here.
3. Lease 1 and lease 2, then `marks.mjs`.
4. The answer goes into the text of #1176: ok, above, or cannot answer, with both ranges.

Place, start of a lease, the lanes that end their watches, and the list of our programs: as in the last section of [rules-514.md](rules-514.md).

## Expected result

"ok". #1176 adds one look into a table and one step of a loop for each row that comes or goes. Building a row with its text and its views is much more work. When it is not so, the limit stays, and the number goes into #1176 before anything else is done.
