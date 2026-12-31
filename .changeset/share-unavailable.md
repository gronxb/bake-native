---
'@bake-native/core': minor
---

**Breaking change.** When the host lacks a share implementation, `Share.share` now rejects with `E_UNAVAILABLE` instead of returning `sharedAction`. Check `hasNative('Share.share')` before calling it.
