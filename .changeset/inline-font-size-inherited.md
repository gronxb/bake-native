---
"@bake-native/core": patch
---

On native targets, an element now takes the inline `font-size` of the element around it, as in a browser. Before, an element without a fixed size of its own went back to 16px, and `em`, `%`, `larger` and `smaller` counted from 16px. An inline `font-size` in `%` now works too; it had no effect. An inline `font-size` that is negative, or `auto`, is ignored, as in a browser. A change that keeps the pixels, such as from no size to `16px`, now reaches the elements inside, from an inline size and from a class. Text inside a parent with an inline size gets smaller or larger on pages that relied on this. In Octane apps and apps without a renderer this can be any text. In React apps it is only text that is not in a `<Text>`, because the outer `<Text>` has a size of its own.
