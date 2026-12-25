---
"@bake-native/core": patch
---

A `ScrollView` or a page that gets taller, or whose content gets shorter, no longer keeps an offset past its end with empty space below the content. The offset moves to the new end in the same commit, and `onScroll` of the `ScrollView` tells it once, on iOS, Android, macOS and Windows. An overscroll of iOS stays alone, and an Android fling away from the new end and an animated `scrollTo` to a place that still exists go on, as in Chromium. On iOS a fling ends at the new end. A right-to-left page keeps its distance from the right edge.
