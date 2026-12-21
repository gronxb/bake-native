---
"@bake-native/core": patch
"@bake-native/react": patch
---

Modal buttons now receive focus events when a dialog opens and when focus returns to the trigger after dismissal. This also fixes React on the web missing the trigger's focus event during unmount.
