# Final gate: speed of the old and the new version

Not filled in. No row has a number yet.

- **Old:** `31b3670504560800c4dc2810bbed1024900addd5`. **New:** `__`. Built, run and judged with the kit at `3a5bce3b5f7c3dbd3a2f413d3df924be22ed615f`.
- **Result:** __ rows are ok, __ are above 3 % or too slow, __ cannot answer.

## How to read a result

| Result | Meaning |
| --- | --- |
| ok | The whole 95 % range of the change is at 3 % or below |
| above 3 % | The whole 95 % range is above 3 % |
| **cannot answer** | The range crosses 3 %, the control is wider than 3 points or not within 3 % of 0, or a run refused the row. **This is a result of its own, never a pass** |

The change is the median of the change within each pair. The control is old against old, ran first and gave the number of pairs.

**Two rows are not covered by this table:** missed frames and the longest gap on Android have no 95 % range. They are judged by their fixed limits, and say "ok" or "too slow".

| Row that said "cannot answer" | First run: pairs, range | Second run: pairs, range | Result |
| --- | --- | --- | --- |
| | | | |

A second run is complete and new. It does not contain the pairs of the first.

## Core, mock host

| Row | Old | New | Change | 95 % range | Width of the control | Result |
| --- | --- | --- | --- | --- | --- | --- |
| `1x first` |  |  |  |  |  |  |
| `1x text_update` |  |  |  |  |  |  |
| `1x text_layout` |  |  |  |  |  |  |
| `1x padding` |  |  |  |  |  |  |
| `1x scroll` |  |  |  |  |  |  |
| `2.625x first` |  |  |  |  |  |  |
| `2.625x text_update` |  |  |  |  |  |  |
| `2.625x text_layout` |  |  |  |  |  |  |
| `2.625x padding` |  |  |  |  |  |  |
| `2.625x scroll` |  |  |  |  |  |  |
| `3x first` |  |  |  |  |  |  |
| `3x text_update` |  |  |  |  |  |  |
| `3x text_layout` |  |  |  |  |  |  |
| `3x padding` |  |  |  |  |  |  |
| `3x scroll` |  |  |  |  |  |  |

Unit: ns. Pairs used: __ of __. Dropped, with their side: __.

| Row | Old | New | Change | 95 % range | Width of the control | Result |
| --- | --- | --- | --- | --- | --- | --- |
| `invalidate .active ~ .item across 128 children` |  |  |  |  |  |  |
| `invalidate .active ~ .item across 512 children` |  |  |  |  |  |  |
| `invalidate .item:has(~ .active) across 128 children` |  |  |  |  |  |  |
| one width change in 512 children |  |  |  |  |  |  |
| balance five words |  |  |  |  |  |  |

Unit: ns per operation. Pairs used: __ of __. Dropped, with their side: __.

## iOS commit, simulator

| Row | Old | New | Change | 95 % range | Width of the control | Result |
| --- | --- | --- | --- | --- | --- | --- |
| `all` |  |  |  |  |  |  |
| `one` |  |  |  |  |  |  |
| `flex` |  |  |  |  |  |  |

Unit: ns. Pairs used: __ of __. Dropped, with their side: __.

## iOS start-up of Norrow, simulator

| Row | Old | New | Change | 95 % range | Width of the control | Result |
| --- | --- | --- | --- | --- | --- | --- |
| `react firstCommitMs` |  |  |  |  |  |  |
| `react processHydratedMs` |  |  |  |  |  |  |
| `octane firstCommitMs` |  |  |  |  |  |  |
| `octane processHydratedMs` |  |  |  |  |  |  |

Unit: ms, with the difference in ms. Pairs used: __ of __. Dropped, with their side: __.

**Known difference between the two sides.** On the new `main`, Norrow in React has `fontSize: 14` written on texts in four files. The gate uses the page source of the old commit on both sides, so these texts get the default size of each version. The pictures of the first pair show whether they look the same.

| Picture | Old | New | Same page? Read by |
| --- | --- | --- | --- |
| React | | | |
| Octane | | | |

`viewsBeforeHermes` and `adoptedNodes`: old __, new __. If they differ, all four rows are "cannot answer".

## iOS list, work per scroll, simulator

| Row | Old | New | Change | 95 % range | Width of the control | Result |
| --- | --- | --- | --- | --- | --- | --- |
| `react mainCpuMs` |  |  |  |  |  |  |
| `react commits` |  |  |  |  |  |  |
| `react hostCalls` |  |  |  |  |  |  |

Unit: ms or counts. Pairs used: __ of __. Dropped, with their side: __.

Not measured: the Octane list. It builds on neither side, because a whole signal as `style` is refused (#562).

`prove` showed __ ms more for 1 ms of extra work in each of 480 steps (about 480 expected).

Work per scroll compared; frame times on a real iPhone not measured.

## Style order

Old side of this row: `21df253a08dd5a9be53ce1ac6da1450c59520432`.

| Row | Old | New | Change | 95 % range | Width of the control | Result |
| --- | --- | --- | --- | --- | --- | --- |
| `encoderOrder plain` |  |  |  |  |  |  |

Unit: ns. Pairs used: __ of __. Dropped, with their side: __.

## Web style in Chromium (#763)

Old side of these rows: `33c8c67f619e2f6622f414f03ecf914df3554b46`.

| Row | Old | New | Change | 95 % range | µs for one view | Width of the control | Result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| React, number |  |  |  |  |  |  |  |
| React, text |  |  |  |  |  |  |  |
| React, flex |  |  |  |  |  |  |  |
| React, other |  |  |  |  |  |  |  |
| React, number, side after |  |  |  |  |  |  |  |
| React, side, number after |  |  |  |  |  |  |  |
| React, text, side after |  |  |  |  |  |  |  |
| React, other, side after |  |  |  |  |  |  |  |
| Octane, number |  |  |  |  |  |  |  |
| Octane, text |  |  |  |  |  |  |  |
| Octane, flex |  |  |  |  |  |  |  |
| Octane, other |  |  |  |  |  |  |  |
| Octane, number, side after |  |  |  |  |  |  |  |
| Octane, side, number after |  |  |  |  |  |  |  |
| Octane, text, side after |  |  |  |  |  |  |  |
| Octane, other, side after |  |  |  |  |  |  |  |

Unit: ms for 1,000 views. Pairs used: __ of __. One view is one write.

React `flex` has its own limit, fixed before the run: the upper end of the 95 % range is at most 0.3 µs for one write. Upper end: __ µs. Its change in %: __.
The program prints the 3 % answer for this row too. The control must be steady for it as for every row.

## Android scrolling, `react/coin-list`

The lowest Android version of the app (`minSdk`) is 29 on the old side and 28 on the new one (#869). The other release settings are the same.

Android version: __. Old APK `sha256 __`, new APK `sha256 __`, `fling.jar` `sha256 __`, device hash `__`. Both builds do the same work: __.

| Row | Old | New | Change | 95 % range | Width of the control | Result |
| --- | --- | --- | --- | --- | --- | --- |
| main thread, median |  |  |  |  |  |  |
| render thread, median |  |  |  |  |  |  |
| main thread, 90th percentile |  |  |  |  |  |  |
| render thread, 90th percentile |  |  |  |  |  |  |

Unit: ms per frame. Pairs used: __ of __. Dropped, with their side: __.

| Row | Old | New | Limit | Control | Result |
| --- | --- | --- | --- | --- | --- |
| missed frames, in total (fixed limit) | | | at most 10 more for 12 pairs | | |
| pairs with a longer longest gap (fixed limit) | | | at most 8 of 12 | | |

- This is the whole version, not the host alone.
- The two threads overlap, so their rows are judged one by one and never added up.
- The 90th percentile counts only if it can answer.
- Fields read: main thread `HandleInputStart` to `SyncQueued`; render thread `SyncStart` to `SwapBuffers`, minus `DequeueBufferDuration`. Frames with a flag, not in the work times: old __, new __.
- Work outside a frame is not measured. On an emulator the render thread says little about a phone.
- The page changes about a tenth of its visible prices once a second, so a frame can also come from a price and not from the list.
- Observations repeated because the list did not coast: __.
