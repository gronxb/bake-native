---
'@bake-native/core': patch
---

Allow `cancel`, `close`, and `toggle` in `native-support.json`'s `element.events` list so `<dialog>` and `[popover]` ref listeners pass native fail-closed checks, matching what the native event dispatcher already handles.
