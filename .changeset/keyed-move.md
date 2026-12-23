---
"@bake-native/core": patch
"@bake-native/react": patch
"@bake-native/octane": patch
---

Keep the views of a list that changes its order. On iOS, Android, macOS and Windows a keyed row that moved could disappear from the screen. A moved node now keeps its view, focus, keyboard, selection, scroll offset and running animations, as the DOM's `moveBefore` does. A row of a `List` and a child of a custom native view still lose the focus when they move.
