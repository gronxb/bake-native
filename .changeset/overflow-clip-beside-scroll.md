---
'@bake-native/core': patch
---

`overflow: clip` beside an axis that is `auto`, `scroll` or `hidden` stays `clip`, as in Chromium. The clipped axis no longer scrolls by touch, by wheel or from a script. A change from `hidden` to `clip` or back moves the scroll range without a new layout, and sticky boxes inside keep their place.
