---
"@bake-native/core": patch
"bake-native": patch
---

`text-align: left` and `right` now stay on their side in right-to-left text on iOS, Android, macOS and Windows, as in a browser. Before, `left` stood on the right and `right` on the left. Text in an `<input>` or `<textarea>` follows the same rule, and no longer the language of the device. `bake inspect baked` shows `start`, `end` and `left` as separate values.

Rebuild the JavaScript of an app with this version to get the right sides. JavaScript built before it sends one number for `textAlign: 'right'` and `'end'` in a style object, and a new app now reads it as `end`. In right-to-left content, such a `right` moves to the left in text fields on iOS and in all text on macOS and Windows. Stylesheets are not affected.
