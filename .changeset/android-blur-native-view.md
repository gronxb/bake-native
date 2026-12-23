---
"@bake-native/core": patch
---

Fix an Android crash when `backdrop-filter: blur()` is over an app's own native view that shows a hardware bitmap, as image loaders often create. The blur now goes without that view; the view itself is drawn as before.
