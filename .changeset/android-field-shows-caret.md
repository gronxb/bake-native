---
"@bake-native/core": patch
---

Fix a `<TextInput>` on Android that never scrolled: in a text longer than the field, one line or many, the caret stayed out of view while typing. An edit, a caret move by key and the focus now show the caret, as in Chromium. A tap and a value that the app sets leave the scroll where it is, and a single line without the focus shows its start.
