---
'@bake-native/core': patch
---

iOS and Android: a `View` with `overflow: auto` or `overflow: scroll` and an `onPress` is pressed by a tap on it or on content without a press of its own. The press was lost, and on Android such a view did not coast after a drag.
