---
"bake-native": patch
---

Check unsupported Intl APIs after tree shaking, including lazy chunks. Native canvas builds now handle optional browser type checks in graphics dependencies without installing DOM or WebXR globals.
