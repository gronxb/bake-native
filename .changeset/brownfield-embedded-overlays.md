---
"@bake-native/core": patch
---

Keep `position: fixed` layers and root-scoped overlays bounded inside embedded brownfield roots while hoisting `<Modal>`, native sheets, overlays stacked above a `<Modal>`, and modal backdrop blur to the OS window with separate modal and sheet viewports and surface-accurate safe-area insets.
