---
"@bake-native/core": patch
"@bake-native/react": patch
"@bake-native/octane": patch
---

`accessible={false}` now works. A `Pressable`, `View`, `Text` or `Image` with it has the ARIA role `none`, unless you write another role. Screen readers reach what is inside a `Pressable`, such as a text field, and a touch still presses it. It is no keyboard stop, except on Android. Before, the prop did nothing and the `Pressable` stayed a button that hid its children on iOS. A written `role="none"` works the same way. On the web, such a `Pressable` is a `<bakenative-button>` instead of a `<button>`.
