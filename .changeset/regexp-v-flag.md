---
"@bake-native/compiler": minor
"@bake-native/core": patch
"bake-native": patch
---

`bake check` and `bake build` refuse the regular expression flag `v` on native targets, in the app and in its packages. Hermes does not have the flag: such an app built without an error and then stopped with a SyntaxError.
