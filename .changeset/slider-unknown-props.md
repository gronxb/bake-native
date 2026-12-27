---
"@bake-native/core": minor
"@bake-native/react": minor
"@bake-native/octane": minor
---

**Breaking change.** A prop that `Slider` does not have is now a build error when you import `Slider` from `@bake-native/react` or `@bake-native/octane`. Before, it was dropped without a message; only an import from `/ui` was checked. The message names what to use: `min` and `max` for `minimumValue` and `maximumValue`, `onValueChange` for `onSlidingComplete`. There is no color prop: each platform draws the slider in its own colors.
