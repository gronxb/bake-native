---
"@bake-native/core": patch
---

An inline value of an inherited property now reaches the elements inside, as in a browser. Before, `pointerEvents`, `visibility`, `whiteSpace`, `wordBreak`, `overflowWrap`, `textTransform` and `cursor` in `style` stopped at the element itself as soon as the page had a stylesheet. That was so for every child, with or without a class. From a class they always worked.

- A press now goes through a layer with `style={{ pointerEvents: 'none' }}` and through what is in it. A child with `pointer-events: auto` still gets the press.
- `style={{ visibility: 'hidden' }}` now hides the children too, except one with `visibility: visible`.
- Text inside an element with one of the four text properties can now break in other places, or show in other letters.

`text-shadow: none` now ends the shadow of an element further out. A new `text-shadow`, `accent-color`, `color-scheme` or `-webkit-font-smoothing` on an element now also reaches the children that are already on the screen.
