---
"@bake-native/core": patch
---

On native targets the page now takes `overflow` from `html` when `html` sets it, and from `body` only otherwise, as on the web. `html { overflow: auto } body { overflow: hidden }` no longer locks the page. A `body` with `overflow: hidden` and a height of its own ends the page there.
