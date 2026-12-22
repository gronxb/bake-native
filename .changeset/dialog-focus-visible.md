---
"@bake-native/core": patch
"@bake-native/react": patch
---

Show the focus ring as Chromium does when a dialog opens or closes, or when a script moves focus. A dialog that is open on load or opened from the keyboard now rings its first control; one opened by a mouse or touch does not. The rule is in the native core, so every renderer and platform shares it.
