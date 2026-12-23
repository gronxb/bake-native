---
'@bake-native/core': major
'@bake-native/react': major
'@bake-native/octane': major
---

This changes how existing apps look: when two names in a `style` set the same side, the later one now wins on every target, as in CSS. `{ paddingHorizontal: 8, padding: 4 }` gives a padding of 4 on every side; before, it gave 8 on the left and right.

- It holds for `padding`, `margin`, `inset`, `gap`, `flex`, `overflow`, `background` (Octane) and the border properties, and for a style array, whose entries count one after another. To keep the old look, write the shorthand first and the sides that differ from it after it.
- On the web, changing or removing one of the two in an update now gives the same result as a new element.
- `Modal` and `Overlay`: a `padding` or `margin` in the app's `style` now applies on every target. Before, they were reset to 0 in most cases (React: always; Octane: except some styles that set `padding` or `margin` itself). A `Modal` or `Overlay` that sets them can look different; remove them to keep the old look.
- React (release builds) and Octane: a negative `flex` now shrinks by its own number: `flex: -2` gives `flex-shrink: 2`; before, every negative number gave 1. `flex: -1` is unchanged, and a React development build still refuses the others. To keep the old look, write `flex: -1`.
- `SectionList`: the paddings and gaps in `contentContainerStyle` follow the same order.
- `List` and `KeyboardAwareScrollView`: `overflow` in the app's `style` now wins over their own `overflowY` on native too, as it did on the web. To keep the old look on native, remove `overflow` from the style.
