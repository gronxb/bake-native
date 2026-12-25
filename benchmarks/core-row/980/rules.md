# #980 against main: what the look at each word costs in the core

Written on 25 and 26 December 2026, before any number. How it runs and what the answers mean: [README.md](../README.md). The commits are in [row.mjs](row.mjs).

#980 breaks a text between its words when one word is wider than the box. To know that, it looks at each letter of a text that does not fit on one line. A text whose words surely fit costs no measure for it. This row says what the look costs.

## What is timed

| Page | Items | The time |
| --- | --- | --- |
| `fits`, decides | 1,000 texts of 8 words, one line that is cut, every word fits | the commit that lays them out for the first time |
| `wrapped`, decides | 1,000 texts of 5 to 10 words on 2 or 3 lines, every word fits | the same |
| `address-visit`, decides nothing | 50 addresses that are cut, in a `List` | a commit with a layout that changes none of them, the mean of 200 |

- The host answers from a fixed table of letter widths. It takes no time of a device, so the added µs are those of the core alone.
- Making the nodes, setting the texts and dropping the document are outside the clock. Styles, layout and the calls to the recording host are inside, on both sides.
- One start gives the median of 9 commits, after 2 that warm up. Each has a new document and other words, so no kept size helps.
- **The same work on both sides:** every text has the right height, the host breaks its lines, and there is one measure for each text and fewer than 10 that all share. Otherwise the program stops, and there is no answer.

## The limit

**The added time for 1,000 texts is at most 1 % of the first mount of the same page on iOS**, for `fits` and for `wrapped`. The upper end of the 95 % range counts.

    limit for one text in µs = 1 % × the shortest `firstCommitMs` of the page on `main` × 1,000 (µs in 1 ms) / 1,000 texts
                             = 0.01 × that time in ms

- **An example, not a measurement:** a page that mounts in 80 ms gives 0.8 µs for one text, and in 45 ms 0.45 µs.
- The time is the shortest of the starts of `main` that count in `<results>/main` of `run-980-ios.sh row`: 8 starts, without the marked ones, and at least 4. A longer time would give a looser limit.
- So that row runs first. `row.mjs` reads the files of its starts from `MOUNT_STARTS` and calculates the limits itself. They stand in the first line of the report, before any time of this row. Nobody types them. Without them nothing starts.
- The `fits` page has 500 rows there, not 1,000, so its limit is twice as strict. If only this form fails, the number for 500 texts goes to the audit beside it.
- 8 starts of `fits` and `wrapped` are also in the other row when the comparison of `address` is above its limit. They only need the row to be finished.
- **The +3 % of the common part is not the limit of this row.** The core alone, without a host that shapes letters, is far faster than a mount, so the same µs are a much larger share of it.

## That the row times the new code

`core.mjs reach` plants one more measure where #980 looks at the words of a text. The commit that is timed here then asks the host 1,000 times more, for `fits` and for `wrapped`. Without the planted measure the number of asks is that of `main`, but for "W". So each text goes through the new code once, inside the clock.

## What the numbers are used for

The added µs for a text of `fits` and `wrapped` go into the calculated scroll on iOS, for a new row and for a visit. A visit does less than a first layout, so that is too high and never too low. For `address` the visit is different: the core goes through the paragraph again after each layout. `address-visit` gives that time.
