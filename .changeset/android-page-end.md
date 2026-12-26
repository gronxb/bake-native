---
'@bake-native/core': patch
---

**On Android the page scrolls to its real end.** Before, the bottom margin or padding of `body` did not count, so the last part of the page stayed below the edge for a finger, for `scrollTo` and for TalkBack. A native host that calls `contentHeightDp()` gets the height of the last update without a call into the core.
