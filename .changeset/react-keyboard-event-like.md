---
'@bake-native/react': patch
'@bake-native/octane': patch
---

`@bake-native/react` and `@bake-native/octane` now export `KeyboardEventLike`, the type of the event that `onKeyDown` and `onKeyUp` handlers receive. `KeyboardEvent` is still the event of the software keyboard.
