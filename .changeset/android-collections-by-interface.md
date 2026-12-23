---
'@bake-native/core': patch
---

Android: values passed from Kotlin to JavaScript are read through the public `List`, `Map` and `Iterator` interfaces. Android 9 reported the class of a `HashMap` iterator as a hidden API.
