---
'@bake-native/core': patch
---

On iOS and Android, an element with `aria-labelledby` gets its new name when the element it names changes: another text, an `aria-label`, another `id`, or an element that comes or goes. An invalid field gets its new error from `aria-errormessage` in the same way on iOS. Until now a screen reader kept the first one. A hidden element now gives its text to `aria-describedby` on macOS and Windows, and a hidden part of a visible element no longer counts in a name, as in a browser. A field also gets a new name from its `<label for>` when a container query, or a focus that goes with its element, changes that label.
