---
"@bake-native/core": patch
---

On native platforms, `offsetLeft`, `offsetTop` and `offsetParent` now match Chromium for more elements. A `position: fixed` element inside a `<Modal>` no longer counts the boxes around the modal. A `position`, a `transform` or a `backdrop-filter` on `body` or `#root` now counts as in a browser. Reading the offsets of every `<Text>` in a long paragraph no longer gets slower with the square of their number.
