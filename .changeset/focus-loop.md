---
"@bake-native/core": patch
---

Fix an app that hung on Android when a screen changed the focus twice in one turn, for example `a.focus(); b.focus()`. The last call now decides which text field has the focus, and each field gets its `focus` and `blur` event once.
