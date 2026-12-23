---
"@bake-native/compiler": patch
"@bake-native/octane": patch
"@bake-native/react": patch
"bake-native": patch
---

`bake build --json` now reports the rule id, file, line and column when it refuses an element or an input type, as it does for other errors.
