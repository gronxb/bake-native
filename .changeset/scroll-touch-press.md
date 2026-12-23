---
"@bake-native/core": minor
"@bake-native/react": minor
"@bake-native/octane": minor
---

On iOS and Android, a touch that stops a coasting scroll no longer presses what is under it: no `onPress`, long press, `:active`, focus change or keyboard dismissal. Before, such a touch ran `onPress` on Android and showed the pressed look on iOS.

On iOS this includes the bounce at the end of a list, where a plain `UIButton` does press. Your app's own buttons keep that behavior.

In content that can scroll, `:active`, the pressed style and `onPressIn` wait 100 ms and do not come if the touch becomes a scroll. After a quick tap, `onPress` runs at the lift and the pressed style shows for at least 150 ms. `onPressIn` and `onPressOut` now come with the pressed look; `pointerdown` and `pointerup` still come with the finger.

**Check your code:**

- **`onPress` can now run before `onPressOut`.** On iOS and Android this happens in content that can scroll, when the finger lifts in less than about 250 ms. Before, `onPressOut` always came first, as it still does on the web and on desktop. Do not read in `onPress` what `onPressOut` stores: use `onPress` alone for the action, and `onPointerUp` for the moment the finger lifts.
- **`event.preventDefault()` in `onPressIn` no longer keeps a text field focused,** and nothing reports it. Call it in `onPointerDown`. On macOS and Windows the button takes focus either way.
