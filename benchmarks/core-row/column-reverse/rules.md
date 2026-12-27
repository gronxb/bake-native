# Scroll boxes that start at their lower end, against main: what the others pay

Written before any number of this row. How it runs and what the answers mean: [README.md](../README.md). The commits are in [row.mjs](row.mjs): `main` is the commit that is merged into the other side, so nothing else differs. Not compiled yet when this was written.

## What is timed

No page has a box with `column-reverse`: the row asks what everything else pays. `MockHostConfig`. One start gives the median of the changes of each page: 120 of them, after 4 to warm up.

| Page | The change | The time is | Decides |
| --- | --- | --- | --- |
| `frames-1000` | 1,000 boxes in a scroll box get another width | the change and its commit | yes, +1 % |
| `rtl-1000` | the same in a right-to-left scroll box whose content is wider than the box, so each box is moved right | the change and its commit | yes, +1 % |
| `boxes-300` | 300 scroll boxes get longer or shorter content; each stands 50px down and stays there | the change and its commit | yes, +1 % |
| `scrolls` | the host reports an offset of a scroll box and the app reads it, 100 times for each of 100 boxes, eight views deep | the reports and the reads. There is no commit | yes, +1 % |

- **`frames-1000` and `rtl-1000`:** each placed box gets the shift of its parent. That was one number, for the right, and is now two, for the right and for below. In the right-to-left box the first one is not zero.
- **`boxes-300`:** each new range is asked for the side of its start on both axes, and both offsets are read from their start.
- **`scrolls`:** the read subtracts the start on both axes. Before, only `scrollLeft` did.
- **The same result on all sides:** after each change every box has its place and width, every scroll box its range and offset, and the sum of all offsets read is right. Otherwise the program stops with "WRONG FRAMES", "WRONG RANGE" or "WRONG OFFSETS".

Not in this row: a box with `column-reverse` itself, which `main` draws at the wrong end, the keyboard, and the C++ bridge.

## The rule

- The limit is 1 %, and the control, `main` against `main`, has to be as good: its range at most 1 point wide and within -1 % and +1 %.
- "ok" for `reversed` on all four pages answers the row, if the planted side below is ABOVE on all four. ABOVE on one of them goes to the audit with its us for each item, before anything is changed.
- "CANNOT ANSWER" is no pass. It goes to the audit.
- **No more than `main`, a condition of its own.** For each page `reversed` may not allocate more bytes, call the allocator more often or tell the host more in one change than `main`, after the warm-up. This is counted, needs no time, and one number above `main` ends the row before the first time, with exit 1. `planted` is held to the same, because its cost is time only.
- No count takes the place of a time in this row.

## The planted slowdown

`planted` is `reversed` with one more commit that never lands: a loop for each placed box, for each new limit of a scroll box, and for one of 100 reads of an offset. `PLANTED` gives the steps of the loop at each of these three places when the program starts, so the calibration sets them without another build.

- The loop has to cost 2 to 3 % on each page, measured on `main`. Then the row sees it as surely as it says "ok" to a side without a difference.
- It has to be ABOVE 1 % on each page. A page where it is not could not have seen a real slowdown of that size: this page has no answer then, whatever `reversed` says.
- So the good end of the row has exit 1, from `planted` alone. Read the answer line by line: `reversed` has to be "ok" four times and `planted` ABOVE four times.
- The count proves that a change reaches the measured code. Each side is built once more with a counter in the same three places: the placed box, the new limit, the read. These programs are never timed. A change of `frames-1000` and `rtl-1000` has to place at least 1,000 boxes, one of `boxes-300` to set at least 300 limits, one of `scrolls` to read 10,000 times. With a smaller count the program stops with "NOT REACHED" and the timed part does not start. All three sides must have the same counts there.

## The calibration

Before the timed row, once, on a quiet machine: `main` against `main`, and `main` against `main` with the loop. The program of `reversed` is not built and not started, so nobody sees a part of the answer. After the builds it takes 19 minutes at most.

- **The loop:** 48 rounds with two trial lengths give the cost of a step. Then 48 rounds look at the three lengths together, at most three times, until each page is between 2 and 3 %.
- **The rounds:** the spread of all pairs of `main` gives the number of rounds for a limit of 1 %, so that each page has a chance of 90 % of a good control and of an "ok" without a difference. The page with the widest spread decides. How it is calculated: `night-math.mjs`.
- **A night** is two hours at most: up to four parts of 19 minutes. Between two parts the merge queue looks.
- **When a night is not enough, or the loop does not get into its range, no timed row runs.** The calibration prints the smallest difference that a night could prove. That goes to the audit.

## The order

1. Compile and count, without a time (`build`, see [README.md](../README.md)). Nothing of it is used later.
2. The calibration.
3. Its line goes into `row.mjs` as `calibrated`, this file gets its numbers, and its SHA-256 goes into `row.mjs` and to the audit. From then on it does not change: with another text nothing starts.
4. The timed row, once. It has no trial of its own. When its control is not within 1 %, the answer is "CANNOT ANSWER".

## What the calibration found

Not run yet.
