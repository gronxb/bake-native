# #1297 against main: the first mount of 1,000 rows

Written before any number of this row. How it runs and what the answers mean: [README.md](../README.md). The commits are in [row.mjs](row.mjs): `main` is the commit before #1297, and `pr1297` is that commit with #1297 merged into it, so nothing else differs. Not compiled yet when this was written.

## What is timed

A new document with a list of 1,000 rows of one class, and `MockHostConfig`. The time is its first commit. Making the document, its sheet and its nodes is outside the clock, and so is freeing them. One start gives the median of the mounts of each page.

| Page | The rule beside `.row { height: 14px }` | Mounts, and warm-up | Decides |
| --- | --- | --- | --- |
| `plain-1000` | `.other`, which matches nothing and asks for no place | 80, 10 | yes, +3 % |
| `first-1000` | `.row:first-child` | 9, 2 | yes, +3 % |
| `odd-1000` | `.row:nth-child(odd)` | 9, 2 | yes, +3 % |

- **`plain-1000`** shows that a list without such a rule does not pay for the repair. It runs first in each start, so that the same work goes before it on both sides.
- **`first-1000` and `odd-1000`** show the repair. By the code the first one now reads one sibling for each row, and the second one reads the list once for each row.
- **The same result on both sides:** after each mount exactly the rows that the rule means are yellow. Otherwise the program stops with "WRONG STYLES".

## The rule

- "ok" on all three pages answers the row. ABOVE on one of them goes to the audit with its us for each row, before anything is changed.
- All limits are 3 %. None is in us.
- **Faster:** "ok" alone says only "not slower". #1297 may be called faster on a page when the whole range of that page is below 0, and with that range. Its size has no limit. I expect more than 75 % less on both pages: 42 ms on `main`, beside 2.2 ms for `.other` (measured on `main` at `99f3771b9`, in the text of #1297).
- `.list:has(> .none) .row`, which #1297 leaves unfinished, is not in this row.

## The count: is the repair reached?

Each side is built once more with a counter, and those programs run once, before the trial. They are never timed. One step is one sibling that is looked at, or one call of `previous_sibling` or `next_sibling`, which search the list for the place of the row.

| Page | `main`, by the code | `pr1297`, by the code |
| --- | --- | --- |
| `first-1000` | 1,000,000 | 999 |
| `odd-1000` | 1,000,000 | 499,500 |

- On `main` row i, from 0, makes i + 1 searches and looks at i siblings. With #1297 there is no search. `:first-child` looks at one sibling for each row but the first, `:nth-child(odd)` at all i before it.
- The count leaves out the entries that a search reads on its way, which is most of the work on `main`. The test in #1297 counts those: 167,666,500 reads for `first-1000`.
- **When `pr1297` does not have fewer steps than `main` on both pages, the repair is not reached.** Then the row is not used, whatever its times say. Another difference to the table goes to the audit, and the row goes on.
- When the trial needs more than 168 rounds only because of these two pages, their count decides in place of their time, and `plain-1000` decides by time. When `plain-1000` is too wide, no round starts, and that goes to the audit.

## Rounds and minutes

The trial, 24 starts of `main`, takes the number of rounds from the widest page. With the functions of this kit:

| Spread of a pair | up to 2 % | 2.5 % | 3 % | 4 % | 5 % | 6 % |
| --- | --- | --- | --- | --- | --- | --- |
| Rounds | 24 | 36 | 48 | 96 | 120 | 156 |

A start of `main` takes about 1.4 s: 22 mounts of 42 ms, 90 of 2.2 ms, and about 2.5 ms around each one to make and free the document. The last number is my guess. A round has 3 starts, and the script takes 25 % more:

| Rounds | 24 | 48 | 96 | 168 |
| --- | --- | --- | --- | --- |
| Minutes, +25 % | 2.1 | 4.2 | 8.5 | 14.8 |

The trial takes 0.6 minutes more. The timed part ends after 19 minutes at the latest, and up to about 1.7 s a start fit into it at 168 rounds. The starts of `pr1297` should be shorter than those of `main`, which the script does not know when it plans.

When the trial is too wide, the mounts of the widest page can be set anew once, before any comparison. The second trial is the last.
