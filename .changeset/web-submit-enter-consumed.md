---
'@bake-native/core': patch
'@bake-native/react': patch
'@bake-native/octane': patch
---

On the web, the Enter that runs `onSubmitEditing` no longer clicks the button that the submit focuses. Closing a `BottomSheet` from `onSubmitEditing` returned focus to the button that opened it, and the same Enter pressed that button and opened the sheet again. A `TextInput` now prevents the default of the Enter it submits, as React Native Web does.
