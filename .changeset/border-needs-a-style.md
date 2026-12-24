---
"@bake-native/core": minor
"@bake-native/react": minor
"@bake-native/octane": minor
---

**Breaking change.** A border now needs a style on native, as on the web.

- **A width alone draws nothing.** `borderWidth: 1` in a `style` prop drew a solid line on iOS, Android, macOS and Windows and none on the web. Add `borderStyle: 'solid'`. For a line on one side write `{ borderWidth: 0, borderBottomWidth: 1, borderStyle: 'solid' }`: a style without a width gives a border of 3 px, as in CSS.
- **`Text`, `TextInput`, `Image` and `Pressable` start with `border: none`**, like a `View`. Until now a width alone in a stylesheet showed on some of them. An Octane `TextInput` on the web no longer has the browser's own border.

Base styles that give every element a style, such as Tailwind's, still win: `border`, `border-b-2` and `divide-y` look as before. `borderStyle` also takes `'none'` and `'hidden'`.

An app bundle built before this change and run in a new native shell (over-the-air updates allow that) loses the borders that have only a width. Build the bundle again with a style for them.
