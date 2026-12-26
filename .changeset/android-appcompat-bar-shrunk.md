---
"@bake-native/core": patch
---

In a minified Android app, a page header uses AppCompat's action bar again. R8 had removed the methods that BakeNative calls on it, so the page could not find the bar.
