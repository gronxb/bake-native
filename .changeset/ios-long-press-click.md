---
'bake-native': patch
---

On iOS a press held longer than a tap now runs `onPress` and `onClick` when the finger lifts, as on Android and the web. Moving the finger more than 10 points or adding a second finger still cancels it.
