---
'@bake-native/core': minor
'@bake-native/react': minor
'@bake-native/octane': minor
---

**Breaking change.** A `List` with its own scroll area keeps the row that the reader looks at in its place when rows come, go or change above it, as a scroll box in Chromium does. Before, only rows added before the first one were seen, so a list whose first row stays the same (a header, a "Load more" row) jumped. A list at its start now stays at its start and shows the new rows. A `stickyToBottom` or `inverted` list starts at its end. A finger on the list, a fling and an animated `scrollToIndex` go on while rows come.

On iOS, the first rows of a `List` with `estimatedItemHeight` now have their own height at once. They kept the estimate until the page changed again.
