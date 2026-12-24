# Final gate: speed of the old and the new version

Not filled in. No row has a number yet.

- **Old:** `31b3670504560800c4dc2810bbed1024900addd5`. **New:** `__`. Kit: `__`.
- **Result:** __ rows pass, __ are above the limit, __ cannot answer.

## How to read a result

| Result | Meaning |
| --- | --- |
| pass | The whole 95 % range of the change is at 3 % or below |
| above the limit | The whole 95 % range is above 3 % |
| **cannot answer** | The range crosses 3 %, the control is wider than 3 points, or a run refused the row. **This is a result of its own, never a pass** |

The change is the median of the change within each pair. The control is old against old and ran first.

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
| `octane mainCpuMs` |  |  |  |  |  |  |
| `octane commits` |  |  |  |  |  |  |
| `octane hostCalls` |  |  |  |  |  |  |

Unit: ms or counts. Pairs used: __ of __. Dropped, with their side: __.

`prove` showed __ ms more for 1 ms of extra work in each of 480 steps (about 480 expected).

Work per scroll compared; frame times on a real iPhone not measured.

## Style order

Old side of this row: `21df253a08dd5a9be53ce1ac6da1450c59520432`.

| Row | Old | New | Change | 95 % range | Width of the control | Result |
| --- | --- | --- | --- | --- | --- | --- |
| `encoderOrder plain` |  |  |  |  |  |  |

Unit: ns. Pairs used: __ of __. Dropped, with their side: __.

## Android scrolling, `react/coin-list`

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
| missed frames, in total | | | at most 10 more | | |
| pairs with a longer longest gap | | | at most 8 of 12 | | |

- This is the whole version, not the host alone.
- The two threads overlap, so their rows are judged one by one and never added up.
- The 90th percentile counts only if its control stays within 3 points.
- Fields read: main thread `HandleInputStart` to `SyncQueued`; render thread `SyncStart` to `SwapBuffers`, minus `DequeueBufferDuration`. Frames with a flag, not in the work times: old __, new __.
- Work outside a frame is not measured. On an emulator the render thread says little about a phone.
- The page changes about a tenth of its visible prices once a second, so a frame can also come from a price and not from the list.
- Observations repeated because the list did not coast: __.
