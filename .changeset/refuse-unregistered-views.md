---
"@bake-native/core": patch
"@bake-native/react": patch
"@bake-native/octane": patch
"bake-native": patch
---

Refuse two native views with the same name or type number at build time on every target, and name both files. A view the host did not register is now an error in a checked build and a log entry in release, instead of an empty box.
