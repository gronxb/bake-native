---
"@bake-native/core": patch
---

Keep `position: fixed` layers and root-scoped overlays bounded inside embedded brownfield roots while hoisting `<Modal>`, native sheets, overlays stacked above a `<Modal>`, and modal backdrop blur to the OS window with separate modal and sheet viewports and surface-accurate safe-area insets. On iOS, a Modal or sheet opened from an embedded root now paints its shadows, rounded backgrounds and backdrop blur at the window's size as soon as it opens. On Android, a blurred Modal shows the page's current frame: the window is copied again only after a page change is on screen.
