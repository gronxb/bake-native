---
'@bake-native/core': minor
'@bake-native/react': minor
---

**Breaking change.** On a native target `scrollLeft` of a right-to-left box, and `x` in its `scroll` event, now go from `0` at the right end down to minus the range, as in a browser; before, they went from `0` at the left end up to the range. `scrollTo` and `scrollIntoView` take and use the same numbers.

`pageX` of a pointer event counts the same way on a right-to-left page.

A right-to-left scroll box, or one with `flex-direction: row-reverse`, starts at its first item and can be scrolled to the last one. Before, it showed the wrong end, and the rest of the content could not be reached. It keeps its distance from the start when the content changes. In React, `scrollToEnd()` of a horizontal `ScrollView` and the offsets of a horizontal `SectionList` follow the direction too.

A `ScrollView` without `overflow` made without the React or Octane component can now be smaller than its content, as a `div` with `overflow: auto`. It starts at its right end in a right-to-left page too.
