---
"@bake-native/core": patch
"@bake-native/react": patch
"@bake-native/octane": patch
---

Keep the views of keyed children that change their order. On iOS, Android, macOS and Windows a keyed row that moved could disappear from the screen. A moved node now keeps its view, focus, keyboard, selection, scroll offset and running animations, as the DOM's `moveBefore` does. Two limits stay. A `List` can create a keyed row again when its data changes, and a text field in it then loses focus and unsaved text. On iOS and Android, a text field in a custom native view can lose focus when the view's keyed children change their order.
