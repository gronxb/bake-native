---
'@bake-native/core': minor
---

**Breaking change.** On a native target `scrollTop` of a scroll box with `flex-direction: column-reverse`, and `y` in its `scroll` event, now go from `0` at the lower end down to minus the range, as in a browser. `scrollTo` and `scrollIntoView` take and use the same numbers. A row with `flex-wrap: wrap-reverse` counts the same way.

Such a box starts at its first item, at the lower end, and can be scrolled up to the last one. Before, the content above the box could not be reached. It keeps its distance from the lower end when its content or its own height changes.

Two things are not as in a browser: a scrolled box does not follow the line that the reader sees when content is added below it (scroll anchoring), and in React `scrollToEnd()` of a vertical `ScrollView` does not go to the upper end of a reversed one. A chat that needs the first uses `List`.
