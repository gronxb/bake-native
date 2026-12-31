---
"@bake-native/core": patch
"@bake-native/react": patch
"@bake-native/octane": patch
---

`ScrollView` supports `pagingEnabled` and `snapToInterval` in React and Octane. A positive interval takes precedence over the page size. Use `onScrollBeginDrag`, `onScrollEndDrag` and `onMomentumScrollEnd` to read `nativeEvent.contentOffset` when a drag starts, the finger lifts and scrolling settles.
