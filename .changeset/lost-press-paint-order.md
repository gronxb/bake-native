---
'@bake-native/core': patch
---

Keep a tap whose pressed look changes the paint order. On iOS a `transform`, an `opacity` below 1, a `z-index` or a `position` set while the finger was down took the pressed view out of its window for a moment, and the system ended the touch: `onPress` never came, and often `onPressOut` did not either. A view now moves to its new place inside the same parent without leaving the window, so a press, the focus and a running scroll go on.
