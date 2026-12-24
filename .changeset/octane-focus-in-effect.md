---
"@bake-native/core": patch
"@bake-native/octane": patch
---

Fix an Octane app on iOS and Android that threw or hung when an effect called `focus()` or `blur()` on a button or another element that is not a text field, and its `onFocus` or `onBlur` set state. The effect now runs once and the new state is shown, as on the web.
