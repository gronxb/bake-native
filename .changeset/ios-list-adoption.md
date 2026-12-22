---
'@bake-native/core': patch
---

On iOS, `List` keeps rows in order when the viewport changes during launch. Scrolling beyond the first screen before JavaScript starts now leaves those cells empty until their own content is ready.
