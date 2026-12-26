---
'@bake-native/core': patch
'@bake-native/react': patch
'@bake-native/octane': patch
---

**A `scrollTo` in the event that creates a `ScrollView`, or adds rows to a `ScrollView` or `List`, now reaches its place.** Before, on the native platforms, it was limited by the content from before the change: a new box stayed at 0, and "add rows, then scroll to the end" stopped at the old end. The scroll now waits for the update of that event, and `onScroll` tells the final offset once. With several scroll calls in one event the last one wins, also between `scrollToOffset`, `scrollToEnd` and `scrollToIndex` of a `List`. `scrollToIndex` also reaches a `List` on Android and iOS when nothing else changes and the app has no stylesheet, and it runs no layout. A native host that calls `bake_node_scroll_to` itself has to commit after it when other changes wait.
