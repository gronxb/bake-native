---
'@bake-native/core': patch
---

On Android, a development build now logs once when haptics stay silent because the app has no `VIBRATE` permission, with the manifest line to add.
