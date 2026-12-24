---
"@bake-native/core": patch
---

Draw borders and gradients in iOS release builds as in debug builds. In a release build with 0.13.0 a border with different sides was missing, and a gradient with a direction such as `linear-gradient(90deg, …)` ran from top to bottom.
