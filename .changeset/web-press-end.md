---
"@bake-native/core": patch
"@bake-native/react": patch
"@bake-native/octane": patch
---

On the web, every `onPressIn` of a `Pressable` now gets one `onPressOut`, unless the button is removed first. Before, `onPressOut` was missing when the browser started to scroll, when the mouse left the button and let go outside, when the window lost the focus, and when the button was disabled while it was pressed. The handler gets `{ type: 'pressout', nativeEvent, currentTarget, clientX, clientY, … }` there, no longer the `pointerup` event itself; its `preventDefault` and `stopPropagation` do nothing. Only the first finger or the main mouse button starts a press: a right or middle click runs no `onPressIn`.
