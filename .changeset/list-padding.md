---
'@bake-native/core': minor
'@bake-native/react': minor
'@bake-native/octane': minor
---

**Breaking change.** The rows of a `List` with its own height lie inside its `padding` and its border, on every target. The padding scrolls with the rows and the border stays in place, as in a scroller of a browser. Before, the rows ignored the padding.

- `contentHeight` in the `onScroll` event has the padding, and `viewportHeight` does not have the border. The same goes for the widths, and for `scrollHeight` and `scrollWidth`.
- `scrollToIndex({ index: 0 })` puts the first row at the edge of the list, so the padding before it is out of view. `scrollToOffset({ offset: 0 })` shows the padding too.
- On the web with React, a `display` in the `style` of a `List` makes its rows ignore the padding. On the web with Octane, the rows are no longer children of the list element, so a CSS rule such as `list > row` does not match them.
