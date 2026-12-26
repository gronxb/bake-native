---
"@bake-native/core": patch
---

Fix the keyboard after a `Modal` on Android: a field that got the focus back from a closing `Modal` always opened the keyboard, also when the user had closed it before. It now comes back only if it was open when the `Modal` opened. A `ref.focus()` of the app opens it always, now also on a field that already has the focus.
