---
'@bake-native/core': minor
'@bake-native/react': minor
'@bake-native/octane': minor
---

**Breaking change.** A `List` with its own scroll area keeps the row that the reader looks at in its place when rows come, go or change above it, as a scroll box in Chromium does. Before, only rows added before the first one were seen, so a list whose first row stays the same (a header, a "Load more" row) jumped. A list at its start now stays at its start and shows the new rows. A `stickyToBottom` or `inverted` list starts at its end. A finger on the list, a fling and an animated `scrollToIndex` go on while rows come.

The index of `scrollToIndex` now counts in the rows that the list shows at the call, on every target. Before, on iOS, Android, macOS and Windows it counted in rows that the app added in the same event. To go to such a row, call `scrollToIndex` in a layout effect.

On iOS, each row of a `List` with `estimatedItemHeight` now has its own height at once. The first rows, and rows that look like the ones before them, kept the estimate until the page changed again.

In such a list `scrollToIndex` now ends at its row on every target, also when rows become higher or lower than the estimate on the way. Before, it could stop some rows before it, or above the end of the list. That also holds when rows are added before the rows there have their heights, as in a chat that opens at its last message. `scrollToEnd` ends at the real end in the same way on the web, iOS and Android.

A `scrollToIndex` ends a fling that still runs. When the reader scrolls, the scroll of the app is over.
