---
"@bake-native/core": patch
"bake-native": patch
---

`text-align: left` and `right` now stay on their side in right-to-left text on iOS, Android, macOS and Windows, as in a browser. Before, `left` stood on the right and `right` on the left. Text in an `<input>` or `<textarea>` follows the same rule, and no longer the language of the device. `bake inspect baked` shows `start`, `end` and `left` as separate values.

Rebuild the JavaScript of an app with this version to get the right sides. JavaScript built before it sends one number for `textAlign: 'left'` and `'start'` in a style object, and one for `'right'` and `'end'`. In right-to-left text these keep the side that they had. Stylesheets are not affected.

`unicode-bidi: plaintext` is not supported on native; the preview shows what the device shows.
