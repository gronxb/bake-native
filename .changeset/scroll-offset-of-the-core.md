---
'@bake-native/core': patch
---

On a native target `element.scrollLeft` and `element.scrollTop` tell where the box stands now. They told the last `scroll` event or the last call, so they could name a place that the box cannot reach, or stay behind when nothing listened to `scroll` on Android. A box that is not shown or does not scroll tells `0`, as in a browser.

`scrollIntoView` with `nearest` goes to the near edge of an element that is larger than its scroll box. In a box with a border it keeps the element inside the border.
