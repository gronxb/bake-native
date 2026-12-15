---
'bake-native': patch
---

On Android, the return key of a single-line `TextInput` ends editing after `onSubmitEditing`, as on iOS: the field blurs and the keyboard closes, also for `returnKeyType` `send`, `go` and `search`. A submit handler that moves focus to another field keeps it there.
