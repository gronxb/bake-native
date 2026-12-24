---
'@bake-native/core': patch
---

macOS and Windows: a box with `border-radius` and borders that differ in color, or that has only some of its sides, draws them along its rounded corners, as browsers do. Before, each side was a straight strip that filled the corners. This also covers an inline box whose border continues on the next line. Dashed and dotted sides are drawn as before.
