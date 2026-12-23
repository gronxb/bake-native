---
"bake-native": minor
"@bake-native/codegen": minor
"@bake-native/compiler": minor
---

Load an app's `Intl` library in a released host on macOS and Android. The library (`Intl.PluralRules`, `ListFormat`, `Segmenter` and the other APIs `locales` adds) now brings its own copy of JSI, so it no longer needs symbols the released hosts do not export. A host refuses a library built from another JSI version and names both versions.
