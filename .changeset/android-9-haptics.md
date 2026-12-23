---
'@bake-native/core': patch
---

Play the built-in haptics on Android 9 as short fixed vibrations: the system's effects need Android 10. A failure other than a missing `VIBRATE` permission now reaches JavaScript instead of being hidden.
