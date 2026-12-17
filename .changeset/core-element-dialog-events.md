---
'@bake-native/core': patch
---

Include `toggle`, `cancel`, and `close` in `native-support.json`'s `element.events` allowlist so fail-closed builds permit `addEventListener`/`removeEventListener` for popover and `<dialog>` events that the native runtime already delivers.
