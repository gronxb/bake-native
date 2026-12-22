---
"@bake-native/core": patch
---

Preserve `Transform` builder instances (`transform().translate(...)`) in React release builds and direct Signal style encoding, and add the 5 missing named colors (`maroon`, `fuchsia`, `lime`, `olive`, `aqua`) to the native Signal color encoder so every validated named color renders without dropping.
