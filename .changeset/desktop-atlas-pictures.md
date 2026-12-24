---
"@bake-native/core": patch
---

macOS and Windows: an app no longer uses more and more graphics memory while it runs. Text with a `text-shadow` made a new picture in every frame and kept the old ones. The same happened to icons and images that turn, to pages with many different images or many blurred boxes, and at each reload in development. A shadow that does not change is now drawn once.
