---
"@bake-native/core": patch
"@bake-native/octane": patch
---

Preserve `Transform` builder instances (`transform().translate(...)`) in React release builds and direct Signal style encoding, only use separate numeric `STYLE_KEY` transform slots when operations are strictly in core's canonical `T -> R -> Skew (single) -> S` order with no repeated axes (delegating repeated or reordered lists across `Transform` builders, RN arrays, and CSS strings to ordered CSS text), and add the 5 missing named colors (`maroon`, `fuchsia`, `lime`, `olive`, `aqua`) to the native Signal color encoder.
