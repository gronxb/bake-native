# #1276 against main: what it costs that children inherit every inline value

Written before any number. How it runs and what the answers mean: [README.md](../README.md). The commits are in [row.mjs](row.mjs): `main` is the commit that #1276 stands on, so nothing else differs. Not compiled yet when this was written.

## What is timed

A list with 1,000 rows of one class, each with a text in it, and `MockHostConfig`. The time is from the change to the end of the commit. One start gives the median of the changes of each page.

| Page | The change | Changes, and warm-up | Decides |
| --- | --- | --- | --- |
| `new-1000` | all rows out, 1,000 new ones in. Making and freeing them is outside the clock | 60, 2 | yes, +3 % |
| `color-1000` | a class of the list gives another `color`, which each row and text inherits | 60, 4 | yes, +3 % |
| `own-1000` | each row has an inline `width` and `opacity`, and gets another `opacity` | 80, 4 | yes, +3 % |
| `inline-1000` | the list gets `pointer-events: none` inline, or gives it up | 40, 4 | no, only reported |
| `class-1000` | the same from a class | 40, 4 | no, only reported |

- **Why these three decide:** no element on them has an inline value of an inherited property. #1276 adds work there all the same: seven more inherited values are compared when an element is styled again (`new-1000`, `color-1000`), `text-shadow` is copied to each child, and an inline style is looked through for more names (`own-1000`).
- **Why the other two do not:** on `main` the inline value stops at the list, so `main` does less there because it is wrong. For the cost, read `inline-1000` of #1276 beside `class-1000` of `main`, which gives the rows the same value.
- **The same result on both sides:** after each change of the first three pages, every row has the color of the list, every text too, and each row its own opacity. Otherwise the program stops with "WRONG STYLES". On `inline-1000` the rows only have to agree with each other.

## The rule

"ok" on all three pages answers the row. ABOVE on one of them goes to the audit with its us for each row, before anything is changed. No count takes the place of a time: when the trial needs more than 168 rounds, no round starts, and that goes to the audit too.

The numbers of changes are my estimate, for about 1 s a start; at 168 rounds of 3 starts, with 25 % more, up to 1.6 s fit into 17 minutes. When the trial says more, the changes of the widest page can be set anew once, before any comparison.

## The one new number

`new-1000` has 60 changes in place of 15 since the first trial, which ran `main` alone; #1276 had not been started. The other pages keep theirs. The first trial is not used, and the second one is the last.

The 24 starts of `main` on this page, in ms (median 3.312):

```
3.198 3.932 3.235 3.327 3.329 3.222 3.283 3.279 3.271 3.467 3.346 3.286
3.305 3.289 3.345 3.260 3.259 3.366 3.786 3.353 3.216 3.462 3.899 3.319
```

Their spread of a pair is 8.53 %, and 168 rounds are enough up to about 6 %. Three starts are 14 to 19 % above the median, and they decide. With the functions of this kit, when so many of them stay high and the others are at the mean of the other 21:

| High starts left | The other 21 spread as now | They spread half as much |
| --- | --- | --- |
| 0 | 2.82 %, 48 rounds | 1.41 %, 24 rounds |
| 1 | 6.10 %, more than 168 | 5.60 %, 156 rounds |
| 2 | 7.77 %, more than 168 | 7.39 %, more than 168 |

- **Why 60 can be enough:** a start gives the median of its changes, so in a high start at least 8 of 15 were slow, and of 60 at least 30 have to be. In those three starts `color-1000`, the next page, was within 2.4 % of its median. So a slow stretch of time ended before half of that page, about 50 ms after this one: at most about 28 slow changes of 60.
- **What this does not prove:** the slowness can belong to this page in such a start and not to a stretch of time. Then no number helps, the trial is too wide again, no round starts, and the row has no answer.
- **Why not more:** a start took 0.4 s. Even if this page took all of it, 60 changes make it 1.5 s, and at most 66 fit into the 1.6 s above.
