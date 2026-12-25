---
"@bake-native/core": patch
"@bake-native/react": patch
---

Let the `class` of a `Picker` change its field on every target. On iOS, Android, macOS and Windows the default look won over the app's class, so `height: 36px` gave a field of 34px. In React the class did not reach the field at all, on the web either. A `Picker` without a class looks as before.
