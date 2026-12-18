---
"@bake-native/core": patch
"@bake-native/codegen": patch
"bake-native": patch
---

Remove the retired global `native` proxy and per-platform host bootstrap JS shims across C++, Android, iOS, and Desktop GPUI. `NativeModuleRegistry`, `hasNative`, `invoke`, and `viewCommand` now dispatch directly through the internal `__bn` JSI bridge and host metadata globals with zero host-prelude JS evaluation at Hermes boot.
