---
"bake-native": patch
---

When an iOS or Android app replaces a built-in module, its package now lists the methods declared in the host schema. For example, if the host provides only `Linking.openURL`, `bake release check` rejects an update that requires `Linking.openSettings`.
