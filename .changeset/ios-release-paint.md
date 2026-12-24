---
"@bake-native/core": patch
---

Draw borders, gradients and corners in iOS release builds as in debug builds. In a release build a border with different sides was missing, a gradient with a direction such as `linear-gradient(90deg, …)` ran from top to bottom, corners with two different radii were round, and a word with a background, border or padding inside a text lost its box.
