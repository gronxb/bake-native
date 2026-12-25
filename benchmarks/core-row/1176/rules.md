# #1176 and #1177 against main: the time of the core for 1,000 new rows under `:first-child`

Written before any number. How it runs and what the answers mean: [README.md](../README.md). The commits are in [row.mjs](row.mjs); #1177 has #1176 in it.

## What is timed

A list with a style stays in the document. Its 1,000 rows are taken out, 1,000 new ones are put in, and the document is committed, with `MockHostConfig`. The sheet has `.row:first-child { background-color: #ffff00 }`.

- The time is from the first row out to the end of the commit. Making the new rows and freeing the old ones is outside it. One start gives the median of 9 such changes, after 2 that warm up.
- **Why a list that stays:** #1176 returns at once as long as no style pass has made the index of the rules, so a first mount would not reach its new code. This is read in the code, not measured. The row does not prove either that the new code is reached.
- **The same result on all sides:** after each change the first row is yellow and no other one is. Otherwise the program stops with "WRONG STYLES", and there is no answer.
- Both pages decide, each with +3 %: `rows-1000` and `rows-100`. The second one is there because of the next section.

An "ok" for both sides on both pages answers the row, and the one on the MacBook Air is dropped. Otherwise the us for each row go to the audit before anything is built on the Air.

## How the time grows

First of all, before the trial, the program mounts lists of 250, 500 and 1,000 rows on `main` alone, for `.row:nth-child(odd)`, for `.row:first-child` and for a rule that asks for no position. No pairs, and no limit. The three lines go to the coordinator and to the audit as soon as they are printed.

`:first-child` is kept as `:nth-child(1)`. The matcher counts all earlier siblings of a row, and it searches the place of each one in the list again. By the code this grows about eightfold for each doubling, on `main` too. If it does, that part fills much of the time of 1,000 rows on all sides, and 3 % of it are more than 3 % of the rest. `rows-100` and the us for each row show it.
