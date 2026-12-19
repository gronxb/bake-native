---
"@bake-native/compiler": patch
"bake-native": patch
---

Report unresolved dynamic imports in native app and worker bundles before Hermes compilation. The diagnostic points to the original source when a source map is available.
