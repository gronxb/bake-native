---
'@bake-native/core': patch
---

Android 11 and newer: a page whose keyboard closes because a `Modal` opens always hears that it closed, once. If Android told the Modal's window late, the page kept the height and the room of a keyboard that was gone.
