---
"@bake-native/core": patch
---

Android: a button or text field that gets the focus when a `Modal` opens keeps it in the modal's window. TalkBack reads it as focused, and the button that opened the modal gets the focus back when it closes.
