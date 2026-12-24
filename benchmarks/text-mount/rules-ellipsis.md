# "…" PR 1 against main: time of text in pieces

Written before the first run. Nothing has been built or run yet.

PR 1 lets the host draw the lines of the core for every text that has texts inside. That is more paint data for the first mount, and one
more host call when a text of another width comes.

- **Old side:** `main` with #1008, #1012 and #1086. Not known yet.
- **New side:** the head of PR 1 on that `main`. Not known yet.
- **Program:** `benchmarks/text-mount` with `TEXT_KINDS="wrapped pieces styles clamped"`. The same page and the same counters on both sides; `diff` of the two `android-pages.sha256` prints nothing.
- **All four kinds have the same texts**, 2 to 4 lines each. They differ only in this:

| Kind | Each row | What changes for it |
| --- | --- | --- |
| `wrapped` | one text | nothing: the control inside the comparison |
| `pieces` | a text with two texts of one style | drawn from the core's pieces, no longer by Android's own layout |
| `styles` | the second one has another color | the same |
| `clamped` | `styles` with a clamp of 4 lines, which cuts nothing | the same |

- **Rows that decide:** `firstCommitMs` of the four `-mount` pages (1,000 rows) and `updateMs` of the four `-update` pages (100 rows).
- **Limit:** the whole 95 % range at +3 % or below, in each of the eight rows. If only the kinds without a clamp are above it, PR 1 keeps the clamp rule and the rest gets its own PR.
- **First, the control:** old side against old side, 12 pairs, for `android-mount` and `android-update`. It is good when its 95 % range is at most 3 points wide and stays within -3 % and +3 %. Otherwise the row says CANNOT ANSWER.
- **Number of pairs:** the last line of each control gives it. If it is above 12, the control is repeated with that number in a new results folder. The numbers go here and into the PR text **before the new side runs**, and do not change after that:

| Kind | Pairs |
| --- | --- |
| `android-mount` | not known yet |
| `android-update` | not known yet |

- **Pictures of the first pair:** 2 to 4 lines in each row, no "…", the second part in green for `styles` and `clamped`. Lines of the old side may break at other places in the kinds in pieces: that is the fault PR 1 repairs. Name those rows.
- Place, one boot, invalid runs and dropped pairs: as in [rules-1008.md](rules-1008.md).
- `firstCommitMs` ends before the first frame is drawn. The time to draw is not in these numbers.
