---
'@bake-native/core': patch
---

Align native hit-testing and touch dispatch with CSS 2.2 Appendix E across Rust (`bake-core` / GPUI), Android, and iOS UIKit:

- Route touches to overflowing children inside `overflow: visible` containers (including transformed and nested descendants and modal dialogs) before lower-painted siblings behind them.
- Enforce CSS z-order and front-sibling touch blocking so opaque front elements (even without click/touch listeners) block touches from falling through to lower siblings such as `z-index: -1` `<input type="range">` controls or covered buttons, while keeping stacking-context negative-z children, `pointer-events: none` overlays, ancestor click bubbling, and scroll gestures working consistently.
