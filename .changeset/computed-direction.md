---
'@bake-native/core': patch
---

`getComputedStyle(element).direction` tells the direction that the element has on a native target, also an inherited one and one that changes later. It always said `ltr`. `flexDirection` can be read too, and the four border widths are in `px`: `1.25em` was told as written.
