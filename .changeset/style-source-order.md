---
'@bake-native/core': major
'@bake-native/react': major
'@bake-native/octane': major
---

This changes how existing apps look: when two names in a `style` set the same side, the later one now wins on every target, as in CSS. `{ paddingHorizontal: 8, padding: 4 }` gives a padding of 4 on every side; before, it gave 8 on the left and right.

- It holds for `padding`, `margin`, `inset`, `gap`, `flex`, `overflow`, `background` and the border properties, and for a style array, whose entries count one after another. To keep the old look, write the shorthand first and the sides that differ from it after it.
- On the web, changing or removing one of the two in an update now gives the same result as a new element.
- `Modal`: a `padding` or `margin` in its `style` now applies on the web too, as it did on native.
- `List` and `KeyboardAwareScrollView`: `overflow` in the app's `style` now wins over their own `overflowY` on native too, as it did on the web.
