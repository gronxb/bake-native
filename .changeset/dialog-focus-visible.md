---
"@bake-native/core": patch
"@bake-native/react": patch
"@bake-native/octane": patch
---

Show the focus ring as Chromium does when a dialog opens or closes, or when a script moves focus. A dialog that is open on load or opened from the keyboard now rings its first control; one opened by a mouse or touch does not. A `<Pressable>` counts as a `<button>` whatever its role, so a dialog opened by pressing a tab or a checkbox does not ring either, while a `<View onPress>` behaves as a `<div>`. The rule is in the native core, so every renderer and platform shares it. The `.baked` first screen now keeps every event handler flag, where it used to drop those above the first sixteen, so a control in a dialog that is open on load has its focus before JavaScript runs. Focus that a script moves with `focus()` or `blur()`, or a tap moves in a native text field, now shows at once instead of with the next change on the page.
