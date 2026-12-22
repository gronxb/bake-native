---
"@bake-native/core": patch
"@bake-native/octane": patch
---

Preserve `Transform` builder instances (`transform().translate(...)`) in React release builds and direct Signal style encoding, only use separate numeric `STYLE_KEY` transform slots when operations are strictly in core's canonical `T -> R -> Skew (single) -> S` order with no repeated axes (delegating repeated or reordered lists across `Transform` builders, RN arrays, and CSS strings to ordered CSS text), and add the 5 missing named colors (`maroon`, `fuchsia`, `lime`, `olive`, `aqua`) to the native Signal color encoder.

Visible effect on native: an app that repeats or reorders transform operations (for example `transform().translate(10, 0).rotate(45).translate(10, 0)` or `[{ scale: 2 }, { translateX: 10 }]`) will look different after this update and will now match the web.
