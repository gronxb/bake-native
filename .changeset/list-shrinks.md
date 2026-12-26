---
"@bake-native/core": minor
"@bake-native/react": minor
"@bake-native/octane": minor
---

**Breaking change.** On iOS, Android, macOS and Windows a `<List>` with a `style` now shrinks when its column or row is too short, as on the web.

Before, a `List` with a `height` kept it, so its end could lie outside the box around it, where nobody could scroll to it. With `height: 108` in a card of 108 px with a border of 1 px, the `List` is now 106 px high and scrolls its last 2 px into view.

To keep the old size, add `flexShrink: 0` to the `style` of the `List`. For a lower limit, use `minHeight`. A `List` with `flex: 1` looks as before.
