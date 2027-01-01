---
"@bake-native/core": patch
---

On native targets the page now takes `overflow` from `html` when `html` sets it, and from `body` only otherwise, as on the web. `html { overflow: auto } body { overflow: hidden }` no longer locks the page. A `body` with `overflow: hidden` and a height of its own ends the page there. A page inside a `position: fixed` `html`, `body` or `#root` does not scroll. On iOS, no finger moves a page with `overflow-x: hidden` or `clip` sideways, and `scrollTo` still does. What a page scrolls over now also includes the children of a `display: contents` view, and leaves out a view without an area and one that lies wholly above the page or to the left of it, as on the web.
