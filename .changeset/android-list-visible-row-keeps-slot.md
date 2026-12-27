---
'@bake-native/core': patch
'@bake-native/react': patch
'@bake-native/octane': patch
---

On Android, a row of a `List` that is on the screen no longer goes blank when more rows are in view than the list has slots. A new row took the slot of a row that was still shown.
