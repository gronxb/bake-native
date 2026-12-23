---
"@bake-native/core": minor
"@bake-native/react": minor
"@bake-native/octane": minor
---

On iOS and Android, a touch that stops a coasting scroll no longer presses what is under it: no `onPress`, long press, `:active`, focus change or keyboard dismissal. Before, such a touch ran `onPress` on Android and showed the pressed look on iOS.

On iOS this includes the bounce at the end of a list, where a plain `UIButton` does press. Your app's own buttons keep that behavior.

In content that can scroll, `:active`, the pressed style and `onPressIn` wait 100 ms and do not come if the touch becomes a scroll. After a quick tap, `onPress` runs at the lift and the pressed style stays for 150 ms. `onPressIn` and `onPressOut` now come with the pressed look; `pointerdown` and `pointerup` still come with the finger.

**Check your code:** `event.preventDefault()` in `onPressIn` no longer keeps a text field focused, and nothing reports it. Call it in `onPointerDown`.
