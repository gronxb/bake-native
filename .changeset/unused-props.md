---
"@bake-native/core": minor
"@bake-native/react": minor
"@bake-native/octane": minor
---

**Breaking change.** `trackColor`, `thumbColor` and `ios_backgroundColor` on `Switch` are now an error that says what to do. Before, they were dropped without a message. Each platform draws the switch in its own colors, so remove the prop.

`hidesWhenStopped` on `ActivityIndicator` is an error for the same reason: a stopped indicator always renders nothing.
