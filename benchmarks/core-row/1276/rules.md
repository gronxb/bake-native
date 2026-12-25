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

`new-1000` has 60 changes in place of 15 since the first trial, which ran `main` alone; #1276 had not been started. The trial gave a spread of a pair of 8.53 % for this page (`color-1000` 2.74 %, `own-1000` 1.92 %), and 168 rounds are enough up to about 6 %. Four times the changes halve the spread when the changes differ independently: about 4.3 %, which needs 96 rounds. Three of the 24 starts were 14 to 19 % slower than the median; when a whole start is slow, more changes do not help, and the row stays without an answer.

A start took 0.4 s. Even if this page took all of that, 60 changes make it 1.5 s, below the 1.6 s above. Nothing else has changed. The first trial is not used, and there is no second new number.
