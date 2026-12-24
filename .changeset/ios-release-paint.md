---
"@bake-native/core": patch
---

Draw borders, gradients and corners in iOS release builds as in debug builds. In a release build with 0.13.0 a border with different sides was missing, a gradient with a direction such as `linear-gradient(90deg, …)` ran from top to bottom, and `border-radius: 50%` on a wide box gave a pill, not an ellipse.
