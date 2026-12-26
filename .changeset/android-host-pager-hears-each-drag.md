---
"@bake-native/core": patch
---

Android: a pager of the host app around a BakeNative root is told about each drag on a `List` or `ScrollView` in the root. Before, only the first drag was reported, and later swipes could move the pager while the list was scrolling.
