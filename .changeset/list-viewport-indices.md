---
"@bake-native/core": patch
"@bake-native/compiler": patch
"@bake-native/react": patch
"@bake-native/octane": patch
---

React and Octane lists can report which rows are on screen. Pass `onVisibleItemsChange` to receive the visible data indices after the first layout and whenever that set changes. Rows mounted outside the viewport are excluded.
