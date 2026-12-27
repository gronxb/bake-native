---
"bake-native": minor
"@bake-native/codegen": minor
"@bake-native/compiler": minor
---

An Android app's `Intl` library (`Intl.PluralRules`, `ListFormat`, `Segmenter` and the other APIs that `intl` names) now brings its own copy of JSI, so it no longer needs symbols that a released host does not export. The Android host refuses a library built from another JSI version and names both versions.
