# Images in running text against main: what the others pay

Written before any number of this row. How it runs and what the answers mean: [README.md](../README.md). The commits are in [row.mjs](row.mjs): `main` is the commit that is merged into the other side, so nothing else differs. Not compiled yet when this was written.

## What is timed

No page has an image in a text: the row asks what everything else pays. `MockHostConfig`, letters of one width. The time is from the change to the end of the commit. One start gives the median of the changes of each page.

| Page | The change | Changes, and warm-up | Decides |
| --- | --- | --- | --- |
| `span-300` | 300 texts with a padded span get another width, and one line more or less | 60, 4 | yes, +1 % |
| `pill-300` | the same with an `inline-block` in place of the span | 60, 4 | yes, +1 % |
| `words-300` | 300 texts with a padded `inline-block` get other words at their end, and one line more or less | 60, 4 | yes, +1 % |
| `images-1000` | 1,000 images in a list, outside of any text, each get another opacity and another width | 120, 4 | yes, +1 % |

- **`span-300` and `pill-300`:** a new width lays out the lines again, with the new code for the breaks beside a box and for the images. It does not prepare the paragraph again.
- **`words-300`:** other words prepare the paragraph again. There each box asks whether it is an image, and an `inline-block` goes another way into the line. Added on 27 December, before any timed run, because the first two pages do not reach this code.
- **`images-1000`:** three new questions are asked for each painted image: is it in a text, how opaque are the spans around it, and what is its padding. Outside of a text each one looks at the parent and stops.
- **The same result on both sides:** after each change each text has the height of its one or two lines, and each image its width and its opacity. Otherwise the program stops with "WRONG LINES" or "WRONG STYLES".

## The rule

- The limit is 1 %, and the control, `main` against `main`, has to be as good: its range at most 1 point wide and within -1 % and +1 %. `limitPercent` in the kit is new for this row; without it everything stays at 3 %.
- "ok" for `images` on all four pages answers the row, if the planted side below is ABOVE on all four. ABOVE on one of them goes to the audit with its us for each item, before anything is changed.
- No count takes the place of a time in this row. The counts are in the report all the same. If the time cannot answer, the audit decides by them.

## The planted slowdown

`planted` is `images` with one more commit that never lands: a small loop in each layout of a paragraph (30 steps) and in each view that is painted (50 steps). By a guess of 1 to 2 ns a step it costs about 3 to 5 % of `span-300`, `pill-300` and `images-1000`; the row measures it. It runs in the same rounds as the others.

- It has to be ABOVE 1 % on each page. A page where it is not could not have seen a real slowdown of that size: this page has no answer then, whatever `images` says.
- So the good end of the row has exit 1, from `planted` alone. Read the answer line by line: `images` has to be "ok" four times and `planted` ABOVE four times.
- The count proves that a change reaches the measured code. Each side is built once more with a counter in the same three places: the layout of a paragraph, its preparation, and the painted view. These programs are never timed. For `span-300` and `pill-300` the layouts have to be at least 300 for each change, for `words-300` the preparations, for `images-1000` the painted views at least 1,000. `images` and `planted` must have the same counts. With a smaller count the program stops with "NOT REACHED" and the timed part does not start.

## Rounds

For a limit of 1 % a spread counts three times as much as for 3 %. With the functions of this kit:

| Spread of a pair | 0.5 % | 0.8 % | 1 % | 1.3 % | 1.6 % | 2 % | 2.3 % |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Rounds | 24 | 36 | 48 | 84 | 120 | 156 | more than 168 |

Of the older rows on this machine `rows-1000` of #1176 had a spread of 1.74 %, which is 120 rounds here. `new-1000` of #1276 had 8.53 %, because three of 24 starts were slow, and that could not be answered. So this row can end after its trial, without a comparison. Then the changes of the widest page can be set anew once, and the second trial is the last.

Four starts in a round, 25 % more, and at most 17 minutes: at 168 rounds a start may take 1.2 s. In an earlier build the first three pages took 0.3 s.
