---
"@bake-native/core": patch
"@bake-native/react": patch
"@bake-native/compiler": patch
---

Remove element and document listeners registered with an `AbortSignal` when the signal is aborted. Listeners registered independently remain active.
