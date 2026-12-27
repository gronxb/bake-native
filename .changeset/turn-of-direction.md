---
"@bake-native/core": patch
---

When `direction` changes between left-to-right and right-to-left, a page or a box that was scrolled sideways now goes to its start, as in a browser. Before, it stayed at its old offset, which could be far from the content. The vertical offset stays.
