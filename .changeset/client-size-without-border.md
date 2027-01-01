---
'@bake-native/core': patch
'bake-native': patch
---

On native, `clientWidth` and `clientHeight` no longer include the border, `clientLeft` and `clientTop` are the widths of the left and top border, and `offsetLeft`, `offsetTop` and `offsetParent` count from the nearest positioned parent, as on the web. Reading one of these members now takes one call into the core instead of three.
