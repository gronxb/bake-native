---
'bake-native': patch
---

On Android, a tap whose `pointerdown` default the page prevents no longer blurs the focused text field and closes the keyboard, as on iOS and the web. A Next button that calls `KeyboardController.setFocusTo('next')` with no field after the focused one now leaves the field and its keyboard open.
