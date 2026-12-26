---
"@bake-native/core": minor
---

**Breaking change.** On iOS, Android, macOS and Windows, `html`, `body` and `#root` now have boxes, as in a browser. Their `height`, `min-height`, `display`, `flex`, `margin`, `padding` and `border` widths change the page.

Before, `html, body, #root { height: 100% }` with `#root { display: flex }` did nothing there: a footer below a `flex: 1` view was at the top of the page, not at the bottom.

A page whose stylesheet has such a rule can look different after the update. Look at the rules for `html`, `body` and `#root` in your stylesheet. Remove the ones that you do not want on native.

A native view that is as high as its content (`fitsContent`) does not use `height`, `min-height` and `max-height` of `html`, `body` and `#root`: its window has no height of its own that they could follow.

A card without a stylesheet that wraps its content did not grow with it, and stayed 1 px high on Android; it now follows its content.

Pages without such a rule can look different too. They now look as in a browser:

- The margin of the first and the last view joins the margin of `body` (8 px, if you do not set it).
- An absolute view without a positioned parent hangs on the window, not on the end of a long page.
- The page scrolls to the end of all that overflows it, also deep in the page.
- A sticky view stays inside the box of `#root`.

Native still draws only one thing of these three: the `background-color` of `html`, or of `body`, fills the window. A `background` on `#root`, and borders, rounded corners, shadows and clipping on any of the three, take their space but are not drawn. Put them on a `View` that fills the page.
