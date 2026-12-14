---
"bake-native": patch
---

Fix an Android crash (`DecorView contains null child at index 1 when traversal in dispatchGetDisplayList`) and dropped overlay taps when rendering `backdrop-filter` behind focused Dialog, Sheet, or Drawer overlays by suppressing foreground views at draw time without mutating `View.visibility` and deferring structural `DecorView` outer-scrim updates outside layout and draw passes.
