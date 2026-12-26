---
'@bake-native/core': patch
'@bake-native/react': patch
'@bake-native/octane': patch
---

An animated `scrollToEnd`, `scrollToOffset` or `scrollToIndex` of a `List` no longer blocks Android when the goal is
far away. The list bound and rendered every row on the way, which took about 10 seconds for 1,040 messages. Now it
goes to two viewports before the goal at once and animates the rest. It also ends exactly at its goal when rows get
their own heights, come or go on the way.

`FlatList` and `SectionList` no longer call `onEndReached` twice when the rows near the end turn out higher than their
estimate.
