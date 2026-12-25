# #1177 against today's `main`: the same gain as in its row?

Written before any number. Counts only, no time: the four sides in [row.mjs](row.mjs) are built and counted with the step `build` of `row.sh`, in an ordinary heavy slot, and nothing is started after it. Not compiled yet when this was written.

The change is the one of [the row of #1176](../1176/rules.md): all rows of a list out and as many new ones in, under `.row:first-child`. For 100 and for 1,000 rows, the most and the fewest of 5 changes after 3 that warm up:

- `rows-100`, `rows-1000`: the children that the sibling search reads, with the counter of `1176/row.mjs`.
- `allocations-100`, `allocations-1000`: the allocations between the first row out and the end of the commit.

**The rule.** "Same" is when both hold:
1. Today #1177 has no more steps than `main`.
2. What #1177 adds in allocations to `main` today is not more than what it added then (`pr1177Then` against `mainThen`).

Anything else goes to the audit. `main` itself may count differently today than then; that is said and decides nothing. By the code `main` has 176,650 steps for 100 rows, then and now: its later changes are not in the file that is counted.
