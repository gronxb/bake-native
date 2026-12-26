---
"@bake-native/core": patch
---

On Android, macOS and Windows a `ScrollView` or a page that gets taller, or whose content gets shorter, no longer keeps an offset past its end with empty space below the content. The offset moves to the new end in the same commit, and `onScroll` of the `ScrollView` tells it once. iOS already did this. On Android a fling away from the new end and an animated `scrollTo` to a place that still exists go on, as in Chromium. A right-to-left page keeps its distance from the right edge.
