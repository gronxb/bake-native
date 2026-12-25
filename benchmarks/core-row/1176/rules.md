# #1176 and #1177 against main: the time of the core for 1,000 new rows under `:first-child`

Written before any number, and changed once after a trial, before any comparison: see "The second try". How it runs and what the answers mean: [README.md](../README.md). The commits are in [row.mjs](row.mjs); #1177 has #1176 in it.

## What is timed

A list with a style stays in the document. Its 1,000 rows are taken out, 1,000 new ones are put in, and the document is committed, with `MockHostConfig`. The sheet has `.row:first-child { background-color: #ffff00 }`.

- The time is from the first row out to the end of the commit. Making the new rows and freeing the old ones is outside it. One start gives the median of 9 such changes, after 2 that warm up; for 100 rows of 291, after 10.
- **Why a list that stays:** #1176 returns at once as long as no style pass has made the index of the rules, so a first mount would not reach its new code. This is read in the code, not measured. The row does not prove either that the new code is reached.
- **The same result on all sides:** after each change the first row is yellow and no other one is. Otherwise the program stops with "WRONG STYLES", and there is no answer.
- Both pages decide, each with +3 %: `rows-1000` and `rows-100`. The second one is there because of the next section. When it alone needs too many rounds, its count decides in place of its time.

An "ok" for both sides on both pages answers the row, and the one on the MacBook Air is dropped. Otherwise the us for each row go to the audit before anything is built on the Air.

## How the time grows

First of all, before the trial, the program mounts lists of 250, 500 and 1,000 rows on `main` alone, for `.row:nth-child(odd)`, for `.row:first-child` and for a rule that asks for no position. No pairs, and no limit. The three lines go to the coordinator and to the audit as soon as they are printed.

`:first-child` is kept as `:nth-child(1)`. The matcher counts all earlier siblings of a row, and it searches the place of each one in the list again. By the code this grows about eightfold for each doubling, on `main` too. If it does, that part fills much of the time of 1,000 rows on all sides, and 3 % of it are more than 3 % of the rest. `rows-100` and the us for each row show it.

## The second try

The first try, on 25 December, ended after its trial, before the first round. Nobody saw a comparison. The spread of a pair was 1.74 % for `rows-1000` and 8.06 % for `rows-100`, and that needs more than 168 rounds. A start took 0.6 s.

**The counts.** The trial and up to 168 rounds have to fit in 19 minutes. A round is 4 starts, and the script takes 25 % more. So a start may take about 1.2 s.

- A start had 11 changes of 1,000 rows and 71 of 100, warm-up included, in 0.65 s at most. A change of 1,000 rows mounts 1,000 new ones. A mount took 44.1 ms on `main`, and I take that as its least time. Then a change of 100 rows takes 2.3 ms at most: (650 - 11 x 44.1) / 71.
- 41 and 601 measured changes, the first idea, are up to 43 x 44.1 + 611 x 2.3 = 3.3 s a start. 168 rounds are then 46 minutes. That does not fit.
- `rows-1000` stays at 9: at a spread of 1.74 % it needs 24 rounds, the least there is.
- `rows-100` gets 291 in place of 61: up to 11 x 44.1 + 301 x 2.3 = 1.2 s a start. The trial takes 28 s and 168 rounds take 16.6 minutes, with the 25 %. About 2 minutes are left for the checks and `once()`.

If the spread of `rows-100` came only from the changes in one start, it would fall to about 3.7 %, which needs 72 to 84 rounds. The part between two starts does not fall, so this is not promised.

**The same minutes, reckoned a second way.** Now from the mounts on `main`: 1.95 ms for 250 rows and 2.3 ms for 1,000 rows without a position. The part without a position grows with the rows, so it is 0.6 ms for 250 and 0.2 ms for 100. The rest, 1.4 ms, grows at least with the square, so it is 0.2 ms at most for 100. A change of 100 rows is then about 0.5 ms, not 2.3, and a start about 11 x 44.1 + 301 x 0.5 = 0.64 s and what the program needs to start. That is about 0.75 s, and 168 rounds are 10.5 minutes. So the first way is the upper end, and both fit. At most 1.25 s a start would fit.

**The count.** For `rows-100` each side is built once more with a counter, and that program runs once, after the builds and outside the 19 minutes. One step is one child that `first_child`, `previous_sibling` or `next_sibling` of `css_bridge/element.rs` reads. The number is the highest of 5 changes, and the lowest is printed too, over the same stretch that is timed. By the code `main` has 176,650 when each new row is styled once: 100 x 101 x 102 / 6 + 100 x 99 / 2. That is a prediction, not a condition: another number is said before the trial, and the row goes on.

What the count does not see: the pass of #1176 over the changed children, which `main` does not have. By the code it reads the 100 children a few times for one change, so some hundred reads beside 176,650. It is in the time of both pages.

**The rule**, fixed before the second trial, which is the last one for this row. When it needs more than 168 rounds only because of `rows-100`, then `rows-1000` decides by time, and for `rows-100` the count decides: #1176 and #1177 may not have more steps than `main`. The time of `rows-100` is then only reported. When `rows-1000` is too wide as well, no round starts and it goes to the audit. The limits stay +3 %.

**What that pass really does, counted later** (at `ff11f4304`, no time): for a change of 1,000 rows it was noted 11 times with 2,000 changed places on a list of 1,000 children, and for a change of 100 rows 70 times with 200 places on 100 children. One more note, 201 places on 100 children, comes from the end of the document of 1,000 rows, outside the clock.
