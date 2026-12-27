---
'@bake-native/core': patch
'@bake-native/react': patch
'@bake-native/octane': patch
---

A scroll of a `List` ends at the same place on every target:

- `scrollToEnd` goes to the end of the rows with their real heights, also in the first `onLayout` of a page. `scrollToOffset` stays at its offset, also when that is the end at the moment of the call. Before, iOS and Android took the one for the other.
- A `stickyToBottom` list that is sent back to its end follows new rows from the call on, also while the scroll is animated.
- `scrollToIndex` in the commit that creates an `inverted` list goes to its row.
- On Android, a mouse wheel and a screen reader end a scroll of the app, as a finger does. On iOS and Android a finger that only stops an animated scroll leaves the list where it is.
- A `stickyToBottom` list at its end on macOS and Windows stays there when the list gets lower or higher, as when a text field under it grows.
- `scrollToIndex` and `scrollToEnd` of a list that is not shown do nothing, as in a browser. The list is where it was when it is back.
