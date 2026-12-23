---
"@bake-native/core": patch
---

Fix a `<TextInput>` on Android that never scrolled: in a text longer than the field, one line or many, the caret stayed out of view while typing. An edit, a caret move and the focus now show the caret, as in Chromium. A value that the app sets leaves the scroll where it is, and a single line without the focus shows its start.
