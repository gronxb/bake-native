---
"@bake-native/core": patch
---

On native targets, `getComputedStyle(element).overflow` now gives the values that the element has, such as `hidden` or `hidden auto`. It always read `visible` for overflow set in a stylesheet.
